/**
 * AuthSession —— account context 的唯一真聚合（ADR-0055，对齐交易侧 OrderSession 的地位）。
 *
 * React-free 状态机 + store，收编登录到可交易的全部编排（原散落在 hyperliquid-auth 的
 * OnboardingEngine + React Provider 两层）：
 *   - master 由壳直接给定（本机 master 签名器）+ agent 选取/供给（AgentSource port）
 *   - agent 供给策略（碰撞重试 + AgentSource 新建 ×2，原内嵌在 React mutation 里）
 *   - 「已批 agent 待钱包列表收敛」记录（原 approvedAgentOverride/Ref 双轨膏药，收进状态机）
 *   - epoch 版本守卫的 refresh（陈旧 /info 响应丢弃；错误正交于 state，不吞 Ready）
 *   - Enable Trading 连签 + 命令生命周期（pending/step/error 进 snapshot，去 React Query）
 *
 * 壳层只做两件事：输入适配（钱包身份 → setInputs）+ 快照订阅（useAuthSession）。
 * 对外发布 `SessionState` 单一状态词汇（见 domain/onboarding.ts）。
 *
 * nonce：master onboarding action 用自持单调源（毫秒时间戳，同毫秒 +1，永不回退）。
 * 本地钱包 master（`nativeConfirmation`）的 Enable Trading 走原子批签：确认前预构建整批，一面原生确认签完（SIGLA-1504）。
 * 可测性：info / exchangeFactory / provisioner / now 全可注入（fake 整机驱动状态迁移）。
 *
 * 阶段拆在 auth-session/：refresh 持有 epoch / 重试 / 续期调度，enable-trading 持有连签、作废与
 * master nonce。两边改同一份 store；跨阶段的作废顺序仍由本工厂收口（ADR-0055 唯一真聚合）。
 */
import {
  createExchangeClient,
  createInfoClient,
  normalizeAddress,
  type Address,
  type NetworkConfig,
} from "@sigla/shared-kernel";

import type { SessionState } from "../domain/onboarding";
import type { AgentSource } from "./agentSource";
import { createAuthSessionEnableTrading } from "./auth-session/authSessionEnableTrading";
import { createAuthSessionRefresh } from "./auth-session/authSessionRefresh";
import { createAuthSessionStore, IDLE_COMMAND, masterKeyOf } from "./auth-session/authSessionStore";
import type {
  AuthSession,
  AuthSessionDeps,
  AuthSessionSnapshot,
} from "./auth-session/authSessionTypes";
import type { AuthSessionInputs, OnboardingExchangeFactory, SessionWallet } from "./authPorts";

export type {
  AuthCommandState,
  AuthSession,
  AuthSessionDeps,
  AuthSessionScheduler,
  AuthSessionSnapshot,
  EnableTradingState,
} from "./auth-session/authSessionTypes";

export function createAuthSession(network: NetworkConfig, deps: AuthSessionDeps = {}): AuthSession {
  const info = deps.info ?? createInfoClient(network);
  const exchangeFactory: OnboardingExchangeFactory =
    deps.exchangeFactory ?? ((exchangeDeps) => createExchangeClient(network, exchangeDeps));
  const now = deps.now ?? Date.now;
  const store = createAuthSessionStore(deps.agentSource ?? null);
  const listeners = new Set<() => void>();
  let snapshot: AuthSessionSnapshot;

  function recomputeSelection(): void {
    // 未认证即无账户身份：read-identity（masterWallet）不越过 SignedOut——壳登出时残留的
    // master 句柄不得让私有数据面板按旧地址重订上一账户。
    if (!store.inputs.authenticated) {
      store.selection = { account: null, master: null, agent: null };
      return;
    }
    const master = store.inputs.masterWallet;
    const account = master?.address ?? null;
    let agent: SessionWallet | null;
    if (!account) {
      agent = null;
    } else {
      const approved = store.approvedAgents.get(normalizeAddress(account));
      const sourceAgent = store.agentSource?.selectAgent({
        masterAddress: account,
        extraAgents: store.extraAgents,
        now: now(),
      });
      agent = approved
        ? // 已批 agent 钉死目标：源给出的签名句柄必须地址逐字匹配，宁可 null（下单门 Resolving），绝不错拿别把。
          sourceAgent && normalizeAddress(sourceAgent.address) === normalizeAddress(approved)
          ? sourceAgent
          : null
        : // agent 从哪来全在 port 后面（#110）：没装源 = 还没有 agent 可选。
          (sourceAgent ?? null);
    }
    store.selection = { account, master: account ? master : null, agent };
  }

  function localAgentAddress(): Address | null {
    const key = masterKeyOf(store.selection);
    if (key) {
      const approved = store.approvedAgents.get(key);
      if (approved) return approved;
    }
    return store.selection.agent?.address ?? null;
  }

  function computeState(): SessionState {
    if (!store.inputs.providerReady) return { kind: "Initializing" };
    if (!store.inputs.authenticated) return { kind: "SignedOut" };
    const account = store.selection.account;
    // 已认证但账户尚未就绪（master 句柄未到位 / 与壳声明的账户地址不符）：一律 Preparing
    //（中性 spinner + 登出逃生口），绝不退化成 SignedOut 闪「Log in」（ADR-0055 Addendum）。
    if (!account) return { kind: "Preparing" };
    const chain = store.chain;
    if (!chain || chain.masterKey !== normalizeAddress(account)) {
      return { kind: "Resolving", masterAddress: account };
    }
    const readiness = chain.readiness;
    switch (readiness.kind) {
      case "WrongRole":
        return { kind: "WrongRole", address: account, role: readiness.role };
      case "NeedsApproval":
        return {
          kind: "NeedsApproval",
          masterAddress: account,
          missing: readiness.missing,
          agentAddress: readiness.agentAddress,
          builderFeeApprovedTenthsOfBp: readiness.builderFeeApprovedTenthsOfBp,
        };
      case "Ready":
        return {
          kind: "Ready",
          masterAddress: account,
          agentAddress: readiness.agentAddress,
          builderFeeApprovedTenthsOfBp: readiness.builderFeeApprovedTenthsOfBp,
        };
    }
  }

  function rebuildSnapshot(): void {
    snapshot = {
      state: computeState(),
      masterWallet: store.selection.master,
      agentWallet: store.selection.agent,
      extraAgents: store.extraAgents,
      refreshError: store.refreshError,
      enable: store.enable,
      builderFee: store.builderFee,
    };
  }

  function emit(): void {
    rebuildSnapshot();
    for (const listener of listeners) listener();
  }

  const refreshPhase = createAuthSessionRefresh({
    store,
    info,
    now,
    scheduler: deps.scheduler,
    builderAddress: network.getBuilderAddress(),
    requiredBuilderFeeTenthsOfBp: network.getBuilderFeeTenthsOfBp(),
    emit,
    recomputeSelection,
    localAgentAddress,
  });

  const enablePhase = createAuthSessionEnableTrading({
    store,
    network,
    exchangeFactory,
    now,
    agentName: deps.agentName,
    agentValidityMs: deps.agentValidityMs,
    refresh: refreshPhase.refresh,
    emit,
    recomputeSelection,
    readState: () => snapshot.state,
  });

  function resetLocal(): void {
    refreshPhase.cancelReassessment();
    refreshPhase.cancelRefreshRecovery();
    store.chain = null;
    store.extraAgents = [];
    store.refreshError = null;
    enablePhase.abandonEnableTrading();
    store.builderFee = IDLE_COMMAND;
    store.approvedAgents.clear();
    store.refreshEpoch += 1;
    store.refreshInFlight = false;
    store.refreshPromise = null;
    store.refreshRecoveryAttempt = 0;
    recomputeSelection();
  }

  function setInputs(next: AuthSessionInputs): void {
    const prev = store.inputs;
    if (
      prev.providerReady === next.providerReady &&
      prev.authenticated === next.authenticated &&
      prev.masterWallet === next.masterWallet
    ) {
      return; // 输入未变，静默（壳层 effect 抖动免疫）
    }
    const prevMasterKey = masterKeyOf(store.selection);
    const prevLocalAgent = localAgentAddress();
    const prevAgentKey = prevLocalAgent ? normalizeAddress(prevLocalAgent) : null;
    const sessionBoundaryChanged = prev.providerReady !== next.providerReady;
    store.inputs = next;
    if (!next.authenticated) {
      resetLocal();
      emit();
      return;
    }
    recomputeSelection();
    const nextMasterKey = masterKeyOf(store.selection);
    const nextLocalAgent = localAgentAddress();
    const nextAgentKey = nextLocalAgent ? normalizeAddress(nextLocalAgent) : null;
    if (
      nextMasterKey !== prevMasterKey ||
      nextAgentKey !== prevAgentKey ||
      sessionBoundaryChanged
    ) {
      // master / agent / 会话边界切换：旧链上裁决与 GRACE 调度作废，重新解析。
      // 换到另一个 master 时在途连签也作废（它签的是旧 master）；master 短暂缺席不算。
      enablePhase.abandonIfSwitchingMaster(nextMasterKey);
      refreshPhase.cancelReassessment();
      refreshPhase.cancelRefreshRecovery();
      store.chain = null;
      store.refreshError = null;
      store.refreshEpoch += 1;
      store.refreshInFlight = false;
      store.refreshPromise = null;
      store.refreshRecoveryAttempt = 0;
      emit();
      if (next.providerReady && nextMasterKey) void refreshPhase.refresh();
      return;
    }
    // 同 master 下输入变化（签名器句柄换新等）；首个就绪信号到位且尚无裁决 → 主动解析。
    if (nextMasterKey && store.chain === null && !store.refreshInFlight) {
      emit();
      void refreshPhase.refresh();
      return;
    }
    emit();
  }

  function disconnect(): void {
    // 立即本地登出（不等壳层回调），随后壳层 setInputs 复述终态。
    store.inputs = { ...store.inputs, authenticated: false, masterWallet: null };
    resetLocal();
    emit();
  }

  rebuildSnapshot();

  return {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setInputs,
    setAgentSource: (next: AgentSource | null) => {
      store.agentSource = next;
      // 换源可能换出另一把 agent（也可能什么都不变）——只在**选取结果真变了**时才动：
      // 壳层这个 effect 的依赖随渲染抖动时，无条件 emit 会「emit → 重渲 → 新引用 → 再 setAgentSource」自激。
      const prevAgent = store.selection.agent;
      recomputeSelection();
      if (store.selection.agent === prevAgent) return;
      // agent 换了 ⇒ 上一轮链上裁决用的 localAgentAddress 已作废（照 setInputs 里 master 切换
      // 那条同样处理）。不重判会让「源装晚了一拍」的用户停在 NeedsApproval，对着一把**已批且
      // 链上 alive** 的 agent 再签一次 approveAgent。
      refreshPhase.cancelReassessment();
      refreshPhase.cancelRefreshRecovery();
      store.chain = null;
      store.refreshEpoch += 1; // 使在途 refresh 失效
      store.refreshInFlight = false;
      store.refreshPromise = null;
      store.refreshRecoveryAttempt = 0;
      emit();
      if (store.selection.account) void refreshPhase.refresh();
    },
    refresh: refreshPhase.refresh,
    invalidateAgent: refreshPhase.invalidateAgent,
    enableTrading: enablePhase.enableTrading,
    cancelEnableTrading: enablePhase.cancelEnableTrading,
    approveBuilderFee: enablePhase.approveBuilderFee,
    revokeBuilderFee: enablePhase.revokeBuilderFee,
    nextMasterNonce: enablePhase.nextMasterNonce,
    disconnect,
  };
}
