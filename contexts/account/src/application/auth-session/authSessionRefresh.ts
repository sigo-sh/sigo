/**
 * AuthSession 的链上复核阶段：epoch 守卫的 refresh、agent 作废、续期重判与失败退避。
 * 不持有第二份会话；作废在途连签不在这里（那是 enable-trading 的 abandon，由工厂按原顺序调用）。
 */
import { normalizeAddress, type Address } from "@sigla/shared-kernel";

import { AGENT_RENEWAL_GRACE_MS } from "../../domain/agentAuthorization";
import {
  deriveChainReadiness,
  type ChainReadinessInputs,
  type ExtraAgentInfo,
  type UserRole,
} from "../../domain/onboarding";
import type { OnboardingInfoSource } from "../authPorts";
import {
  masterKeyOf,
  toError,
  type AuthSessionStore,
  type ChainAssessment,
} from "./authSessionStore";
import type { AuthSessionScheduler } from "./authSessionTypes";

const MAX_TIMER_DELAY_MS = 2_147_483_647;
const REFRESH_RECOVERY_BASE_MS = 1_000;
const REFRESH_RECOVERY_MAX_MS = 30_000;

const DEFAULT_SCHEDULER: AuthSessionScheduler = {
  schedule: (callback, delayMs) => globalThis.setTimeout(callback, delayMs),
  cancel: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export interface AuthSessionRefreshDeps {
  readonly store: AuthSessionStore;
  readonly info: OnboardingInfoSource;
  readonly now: () => number;
  readonly scheduler: AuthSessionScheduler | undefined;
  readonly builderAddress: Address;
  readonly requiredBuilderFeeTenthsOfBp: number;
  readonly emit: () => void;
  readonly recomputeSelection: () => void;
  readonly localAgentAddress: () => Address | null;
}

export interface AuthSessionRefreshPhase {
  readonly refresh: () => Promise<void>;
  readonly invalidateAgent: (agentAddress: Address) => Promise<void>;
  readonly cancelReassessment: () => void;
  readonly cancelRefreshRecovery: () => void;
}

export function createAuthSessionRefresh(deps: AuthSessionRefreshDeps): AuthSessionRefreshPhase {
  const {
    store,
    info,
    now,
    builderAddress,
    requiredBuilderFeeTenthsOfBp,
    emit,
    recomputeSelection,
    localAgentAddress,
  } = deps;
  const scheduler = deps.scheduler ?? DEFAULT_SCHEDULER;
  let scheduledRefreshRecovery: unknown = null;
  let refreshRecoveryEpoch = 0;
  let scheduledReassessment: unknown = null;
  let scheduleEpoch = 0;

  function cancelReassessment(): void {
    scheduleEpoch += 1;
    if (scheduledReassessment === null) return;
    scheduler.cancel(scheduledReassessment);
    scheduledReassessment = null;
  }

  function cancelRefreshRecovery(): void {
    refreshRecoveryEpoch += 1;
    if (scheduledRefreshRecovery === null) return;
    scheduler.cancel(scheduledRefreshRecovery);
    scheduledRefreshRecovery = null;
  }

  function scheduleRefreshRecovery(masterKey: string): void {
    cancelRefreshRecovery();
    const epoch = refreshRecoveryEpoch;
    const delayMs = Math.min(
      REFRESH_RECOVERY_BASE_MS * 2 ** store.refreshRecoveryAttempt,
      REFRESH_RECOVERY_MAX_MS,
    );
    store.refreshRecoveryAttempt += 1;
    scheduledRefreshRecovery = scheduler.schedule(() => {
      scheduledRefreshRecovery = null;
      if (epoch !== refreshRecoveryEpoch || masterKeyOf(store.selection) !== masterKey) return;
      void refresh();
    }, delayMs);
  }

  function agentRenewalAt(assessment: ChainAssessment): number | null {
    if (assessment.readiness.kind !== "Ready") return null;
    const target = normalizeAddress(assessment.readiness.agentAddress);
    const validUntil = assessment.inputs.agents.reduce<number | null>((latest, candidate) => {
      if (normalizeAddress(candidate.address) !== target) return latest;
      return latest === null ? candidate.validUntil : Math.max(latest, candidate.validUntil);
    }, null);
    if (validUntil === null || !Number.isFinite(validUntil)) return null;
    return validUntil - AGENT_RENEWAL_GRACE_MS;
  }

  function scheduleReassessment(): void {
    cancelReassessment();
    const chain = store.chain;
    if (!chain) return;
    const renewalAt = agentRenewalAt(chain);
    if (renewalAt === null) return;

    const epoch = scheduleEpoch;
    const remaining = Math.max(0, renewalAt - now());
    const delayMs = Math.min(remaining, MAX_TIMER_DELAY_MS);
    scheduledReassessment = scheduler.schedule(() => {
      scheduledReassessment = null;
      if (epoch !== scheduleEpoch || !store.chain) return;
      if (now() < renewalAt) {
        scheduleReassessment();
        return;
      }
      // now() 之后再读 store：与原先闭包里的 `chain` 绑定同一时刻。
      const current = store.chain;
      store.chain = {
        ...current,
        readiness: deriveChainReadiness({ ...current.inputs, now: now() }),
      };
      // 跨过续期窗口：agent 源可能不再交出那把旧 key（续期换新地址），选取跟着重算。
      recomputeSelection();
      emit();
      scheduleReassessment();
    }, delayMs);
  }

  async function runRefresh(): Promise<void> {
    const account = store.selection.account;
    if (!account) {
      store.chain = null;
      store.extraAgents = [];
      store.refreshError = null;
      emit();
      return;
    }
    const epoch = ++store.refreshEpoch;
    store.refreshInFlight = true;
    const addr = account;
    const masterKey = normalizeAddress(addr);
    try {
      const [role, multiSigSigners, approvedBuilders, maxBuilderFeeTenthsOfBp, agents] =
        await Promise.all([
          info.userRole({ user: addr }).then((r) => r.role as UserRole),
          info.userToMultiSigSigners({ user: addr }),
          info.approvedBuilders({ user: addr }) as Promise<ReadonlyArray<Address>>,
          info.maxBuilderFee({ user: addr, builder: builderAddress }),
          info.extraAgents({ user: addr }).then(
            (list) =>
              list.map((a) => ({
                address: a.address,
                name: a.name,
                // SDK 0.33 起 validUntil 可为 null（无到期 agent）→ 收敛为永不过期，对齐 alive 语义。
                validUntil: a.validUntil ?? Number.POSITIVE_INFINITY,
              })) as ReadonlyArray<ExtraAgentInfo>,
          ),
        ]);
      // epoch 守卫：陈旧响应 / master 已切换 → 丢弃，不覆盖新状态。
      if (epoch !== store.refreshEpoch) return;
      if (masterKeyOf(store.selection) !== masterKey) return;
      let reconciliationError: Error | null = null;
      try {
        await store.agentSource?.reconcileAgent?.({
          masterAddress: account,
          extraAgents: agents,
          now: now(),
        });
      } catch (err) {
        // 本地删除失败不能保留幽灵 Ready：source 已先摘掉死 key，继续产出 NeedsApproval，
        // 同时把持久层错误挂到 refreshError 供重试/诊断。
        reconciliationError = toError(err);
      }
      if (epoch !== store.refreshEpoch) return;
      if (masterKeyOf(store.selection) !== masterKey) return;
      store.refreshInFlight = false;
      cancelRefreshRecovery();
      store.refreshRecoveryAttempt = 0;
      store.extraAgents = agents;
      recomputeSelection(); // alive extraAgents 参与内嵌候选消歧
      const readinessInputs: Omit<ChainReadinessInputs, "now"> = {
        role,
        multiSigSigners,
        approvedBuilders,
        maxBuilderFeeTenthsOfBp,
        requiredBuilderFeeTenthsOfBp,
        agents,
        localAgentAddress: localAgentAddress(),
        builderAddress,
      };
      store.chain = {
        masterKey,
        inputs: readinessInputs,
        readiness: deriveChainReadiness({ ...readinessInputs, now: now() }),
      };
      store.refreshError = reconciliationError;
      emit();
      scheduleReassessment();
    } catch (err) {
      if (epoch !== store.refreshEpoch) return;
      store.refreshInFlight = false;
      store.refreshError = toError(err);
      emit();
      scheduleRefreshRecovery(masterKey);
    }
  }

  function refresh(): Promise<void> {
    if (store.refreshPromise) return store.refreshPromise;
    const request = runRefresh().finally(() => {
      if (store.refreshPromise === request) store.refreshPromise = null;
    });
    store.refreshPromise = request;
    return request;
  }

  async function invalidateAgent(agentAddress: Address): Promise<void> {
    const account = store.selection.account;
    const currentAgent = store.selection.agent;
    if (
      !account ||
      !currentAgent ||
      normalizeAddress(currentAgent.address) !== normalizeAddress(agentAddress)
    ) {
      return;
    }

    // 适配器的 async 方法会在首个 await 前同步摘掉身份；随后立即作废 Ready 裁决，写门先关。
    const invalidation = store.agentSource?.invalidateAgent?.({
      masterAddress: account,
      agentAddress,
    });
    store.approvedAgents.delete(normalizeAddress(account));
    cancelReassessment();
    store.chain = null;
    store.refreshEpoch += 1;
    store.refreshInFlight = false;
    store.refreshPromise = null;
    cancelRefreshRecovery();
    store.refreshRecoveryAttempt = 0;
    recomputeSelection();
    emit();

    let invalidationError: Error | null = null;
    try {
      await invalidation;
    } catch (err) {
      invalidationError = toError(err);
    }
    await refresh();
    if (invalidationError && store.refreshError === null) {
      store.refreshError = invalidationError;
      emit();
    }
  }

  return { refresh, invalidateAgent, cancelReassessment, cancelRefreshRecovery };
}
