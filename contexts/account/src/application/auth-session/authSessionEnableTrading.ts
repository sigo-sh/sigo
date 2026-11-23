/**
 * AuthSession 的 Enable Trading 阶段：逐签 / 原子批签、连签作废、master nonce、builder fee 重签。
 * single-flight（`enableTradingRun`）留在本阶段，不拆到工厂另一半——作废和它签的是哪把 master 是一件事。
 */
import type { Hex } from "viem";

import {
  asAddress,
  normalizeAddress,
  type Address,
  type NetworkConfig,
  type SigningWallet,
} from "@sigla/shared-kernel";
import type { TypedDataPayload } from "@sigla/wallet";

import { agentAuthorizationName, DEFAULT_AGENT_NAME } from "../../domain/agentAuthorization";
import type { ApprovalStep, SessionState } from "../../domain/onboarding";
import { classifyWalletError } from "../../domain/walletError";
import { NoAgentSourceError } from "../agentSource";
import type {
  NativeConfirmation,
  OnboardingExchange,
  OnboardingExchangeFactory,
} from "../authPorts";
import {
  captureUserSignedAction,
  presignedSigningWallet,
} from "../master-signing/presignedUserAction";
import { createWalletSigner, type WalletOperationPhase } from "../walletSigner";
import { IDLE_COMMAND, IDLE_ENABLE, toError, type AuthSessionStore } from "./authSessionStore";

/** 原子批签连签里预构建好的一步：typed data 与回放提交所需的入参（含 nonce）。 */
type PreparedApproval = {
  readonly nonce: number;
  readonly typedData: TypedDataPayload;
} & (
  | { readonly step: "agent"; readonly agentAddress: Address; readonly agentName: string }
  | { readonly step: "builderFee"; readonly maxFeeRate: string }
);

/** 在途的 Enable Trading 连签（single-flight）。 */
interface EnableTradingRun {
  /** 这次连签签的是哪个 master。 */
  readonly masterKey: string;
  readonly promise: Promise<boolean>;
  /** 让 `promise` 立即以 false 结束（不等钱包回来）。 */
  readonly abandon: () => void;
}

/** 连签作废后钱包才回签名 → 丢弃，不交给 SDK 提交上链。 */
function dropStaleSignatures(signer: SigningWallet, isCurrent: () => boolean): SigningWallet {
  return {
    ...signer,
    async signTypedData(params) {
      const signature = await signer.signTypedData(params);
      if (!isCurrent()) throw new Error("AuthSession: enable trading abandoned");
      return signature;
    },
  };
}

function createMasterNonce(now: () => number): () => number {
  let last = 0;
  return () => {
    const current = now();
    last = current > last ? current : last + 1;
    return last;
  };
}

export interface AuthSessionEnableTradingDeps {
  readonly store: AuthSessionStore;
  readonly network: NetworkConfig;
  readonly exchangeFactory: OnboardingExchangeFactory;
  readonly now: () => number;
  readonly agentName: string | (() => string) | undefined;
  readonly agentValidityMs: number | undefined;
  readonly refresh: () => Promise<void>;
  readonly emit: () => void;
  readonly recomputeSelection: () => void;
  readonly readState: () => SessionState;
}

export interface AuthSessionEnableTradingPhase {
  readonly enableTrading: () => Promise<boolean>;
  readonly cancelEnableTrading: () => void;
  readonly abandonEnableTrading: () => void;
  /** 换到另一个 master 时作废在途连签；master 短暂缺席（next 为 null）不算。 */
  readonly abandonIfSwitchingMaster: (nextMasterKey: string | null) => void;
  readonly approveBuilderFee: () => Promise<void>;
  readonly revokeBuilderFee: () => Promise<void>;
  readonly nextMasterNonce: () => number;
}

export function createAuthSessionEnableTrading(
  deps: AuthSessionEnableTradingDeps,
): AuthSessionEnableTradingPhase {
  const { store, network, exchangeFactory, now, refresh, emit, recomputeSelection, readState } =
    deps;
  const configuredAgentName = deps.agentName ?? DEFAULT_AGENT_NAME;
  const agentName = (): string =>
    typeof configuredAgentName === "function" ? configuredAgentName() : configuredAgentName;
  const agentGrantName = (at: number): string =>
    agentAuthorizationName(at, agentName(), deps.agentValidityMs);
  const builderAddress = network.getBuilderAddress();
  const nextNonce = createMasterNonce(now);
  let enableTradingRun: EnableTradingRun | null = null;

  function masterExchange(
    onPhase?: (phase: WalletOperationPhase) => void,
    isCurrent?: () => boolean,
  ): OnboardingExchange {
    const master = store.selection.master;
    if (!master) throw new Error("AuthSession: no master wallet");
    const signer = createWalletSigner(master, network, onPhase);
    return exchangeFactory({
      wallet: isCurrent ? dropStaleSignatures(signer, isCurrent) : signer,
      nonceManager: nextNonce,
    });
  }

  /** agent 已上链批准：钉死本地选取。已作废的连签晚到 ⇒ 链上事实交给新会话的 refresh 复核，不写回。 */
  function recordApprovedAgent(
    agentAddress: Address,
    masterKey: string,
    isCurrent: () => boolean,
  ): void {
    if (!isCurrent()) return;
    store.approvedAgents.set(masterKey, agentAddress);
    recomputeSelection();
    emit();
  }

  async function approveAgentOnChain(
    agentAddress: string,
    masterKey: string,
    exchange: OnboardingExchange,
    isCurrent: () => boolean,
  ): Promise<void> {
    await exchange.approveAgent({
      agentAddress: asAddress(agentAddress),
      agentName: agentGrantName(now()),
    });
    recordApprovedAgent(asAddress(agentAddress), masterKey, isCurrent);
  }

  /**
   * agent 供给策略（原 React mutation 内嵌逻辑归位）：先试既有候选；
   * 「extra agent already used」碰撞 → 本次至多新建一把（HL agent 地址禁复用）；
   * 新地址仍碰撞则本次失败，下一次明确 Enable Trading 才允许再换一把。
   */
  async function ensureAgentApproved(
    masterKey: string,
    exchange: OnboardingExchange,
    isCurrent: () => boolean,
  ): Promise<void> {
    const candidate = store.selection.agent;
    if (candidate) {
      try {
        await approveAgentOnChain(candidate.address, masterKey, exchange, isCurrent);
        return;
      } catch (err) {
        if (classifyWalletError(err) !== "extraAgentAlreadyUsed") throw err;
        // 没有源可换 ⇒ 原样抛回 HL 那条碰撞错，别拿「没有 agent 源」把真拒因盖掉
        // （classifyWalletError 只看得见抛出来的那一个）。
        if (!store.agentSource) throw err;
      }
    }
    // 没装 agent 源时走到这里：**不裸 throw 一句字符串**，抛带 kind 判别式的
    // NoAgentSourceError（enable.error 里可与「用户拒签 / HL 拒单」分开归类）。
    if (!store.agentSource) {
      throw new NoAgentSourceError();
    }
    // 已作废就别再新建 agent、别再拉起一次钱包签名。
    if (!isCurrent()) return;
    const provisioned = await store.agentSource.provisionAgent();
    if (!isCurrent()) return;
    await approveAgentOnChain(provisioned.address, masterKey, exchange, isCurrent);
  }

  /** 逐签连签（master 没有原子批签面时，如 DEV 本地私钥）：每一签走签名器自己的确认。 */
  async function runSequentialApprovals(
    state: Extract<SessionState, { kind: "NeedsApproval" }>,
    masterKey: string,
    isCurrent: () => boolean,
  ): Promise<void> {
    for (const step of state.missing) {
      if (!isCurrent()) return;
      store.enable = { ...store.enable, step, phase: null };
      emit();
      const exchange = masterExchange((phase) => {
        if (!isCurrent()) return;
        store.enable = { ...store.enable, phase };
        emit();
      }, isCurrent);
      if (step === "agent") {
        await ensureAgentApproved(masterKey, exchange, isCurrent);
      } else {
        await exchange.approveBuilderFee({
          maxFeeRate: network.getBuilderMaxFeeRate(),
          builder: builderAddress,
        });
      }
    }
  }

  /**
   * 原子批签连签（本地钱包 master，父票 SIGLA-1492 决策 14）：确认**前**把整批 payload 一次构建好——连续的 master
   * nonce、确认前时间的 `agentName`、按刷新结果（`missing`）决定是否含 builder fee——交原生确认面一次签完，再按序提交；
   * 中途失败即停，余下签名丢弃。agent 撞号（`extraAgentAlreadyUsed`）⇒ 整批作废、换一把新 agent、重新构建并确认，
   * 不在同一批内换内容（同 `ensureAgentApproved`：本次至多新建一把）。
   */
  async function runNativeApprovals(
    state: Extract<SessionState, { kind: "NeedsApproval" }>,
    masterKey: string,
    native: NativeConfirmation,
    isCurrent: () => boolean,
  ): Promise<void> {
    const master = store.selection.master;
    if (!master) throw new Error("AuthSession: no master wallet");
    let remaining: readonly ApprovalStep[] = state.missing;
    let agent: Address | null = store.selection.agent?.address ?? null;
    let provisioned = false;

    while (remaining.length > 0) {
      if (!isCurrent()) return;
      if (remaining[0] === "agent" && agent === null) {
        if (!store.agentSource) throw new NoAgentSourceError();
        const fresh = await store.agentSource.provisionAgent();
        if (!isCurrent()) return;
        agent = fresh.address;
        provisioned = true;
      }
      const batch = await prepareApprovals(master.address, remaining, agent);
      if (!isCurrent()) return;
      store.enable = { ...store.enable, step: remaining[0] ?? null, phase: "awaitingSignature" };
      emit();
      const signatures = await native.signTypedDataBatch(batch.map((item) => item.typedData));
      // 确认面挂着时连签被作废：签名丢弃，不提交上链。
      if (!isCurrent()) return;

      let collided = false;
      for (const [index, item] of batch.entries()) {
        const signature = signatures[index];
        if (signature === undefined) throw new Error("AuthSession: missing batch signature");
        store.enable = { ...store.enable, step: item.step, phase: "submitting" };
        emit();
        try {
          await submitApproval(master.address, item, signature);
        } catch (err) {
          const canReplace =
            item.step === "agent" &&
            !provisioned &&
            store.agentSource !== null &&
            classifyWalletError(err) === "extraAgentAlreadyUsed";
          if (!canReplace) throw err;
          agent = null;
          remaining = remaining.slice(index);
          collided = true;
          break;
        }
        if (!isCurrent()) return;
        if (item.step === "agent") recordApprovedAgent(item.agentAddress, masterKey, isCurrent);
      }
      if (!collided) remaining = [];
    }
  }

  /** 干跑 exchange 取整批 typed data：每步一个新的 master nonce（连续两签 = 连续两个 nonce）。 */
  async function prepareApprovals(
    masterAddress: Address,
    steps: readonly ApprovalStep[],
    agent: Address | null,
  ): Promise<PreparedApproval[]> {
    const prepared: PreparedApproval[] = [];
    for (const step of steps) {
      const nonce = nextNonce();
      if (step === "agent") {
        if (agent === null) throw new Error("AuthSession: no agent to approve");
        const name = agentGrantName(now());
        const typedData = await captureUserSignedAction(masterAddress, network, (wallet) =>
          exchangeFactory({ wallet, nonceManager: () => nonce }).approveAgent({
            agentAddress: agent,
            agentName: name,
          }),
        );
        prepared.push({ step, nonce, typedData, agentAddress: agent, agentName: name });
      } else {
        const maxFeeRate = network.getBuilderMaxFeeRate();
        const typedData = await captureUserSignedAction(masterAddress, network, (wallet) =>
          exchangeFactory({ wallet, nonceManager: () => nonce }).approveBuilderFee({
            maxFeeRate,
            builder: builderAddress,
          }),
        );
        prepared.push({ step, nonce, typedData, maxFeeRate });
      }
    }
    return prepared;
  }

  /** 用同一组入参与 nonce 回放 exchange 调用，签名器只交出确认过的那份预签名。 */
  async function submitApproval(
    masterAddress: Address,
    item: PreparedApproval,
    signature: Hex,
  ): Promise<void> {
    const exchange = exchangeFactory({
      wallet: presignedSigningWallet(masterAddress, network, item.typedData, signature),
      nonceManager: () => item.nonce,
    });
    if (item.step === "agent") {
      await exchange.approveAgent({ agentAddress: item.agentAddress, agentName: item.agentName });
    } else {
      await exchange.approveBuilderFee({ maxFeeRate: item.maxFeeRate, builder: builderAddress });
    }
  }

  async function runEnableTrading(
    state: Extract<SessionState, { kind: "NeedsApproval" }>,
    masterKey: string,
    run: EnableTradingRun,
  ): Promise<boolean> {
    const isCurrent = () => enableTradingRun === run;
    const native = store.selection.master?.nativeConfirmation;
    try {
      if (native) {
        await runNativeApprovals(state, masterKey, native, isCurrent);
      } else {
        await runSequentialApprovals(state, masterKey, isCurrent);
      }
      if (!isCurrent()) return false;
      store.enable = { pending: true, step: null, phase: null, error: null };
      await refresh();
      if (!isCurrent()) return false;
      store.enable = IDLE_ENABLE;
      emit();
      return true;
    } catch (err) {
      if (!isCurrent()) return false;
      // 部分成功（如 agent 已批、fee 拒签）也复核链上状态，missing 收窄到剩余步骤。
      store.enable = { pending: true, step: null, phase: null, error: null };
      await refresh();
      if (!isCurrent()) return false;
      store.enable = { pending: false, step: null, phase: null, error: toError(err) };
      emit();
      return false;
    }
  }

  function enableTrading(): Promise<boolean> {
    if (enableTradingRun) return enableTradingRun.promise;
    const state = readState();
    if (state.kind !== "NeedsApproval") return Promise.resolve(state.kind === "Ready");
    const master = store.selection.master;
    if (!master) return Promise.resolve(false);
    const masterKey = normalizeAddress(master.address);

    let abandon!: () => void;
    const abandoned = new Promise<boolean>((resolve) => {
      abandon = () => resolve(false);
    });
    const run: EnableTradingRun = {
      masterKey,
      abandon,
      promise: Promise.race([
        Promise.resolve().then(() => runEnableTrading(state, masterKey, run)),
        abandoned,
      ]).finally(() => {
        if (enableTradingRun === run) enableTradingRun = null;
      }),
    };
    enableTradingRun = run;
    store.enable = { pending: true, step: null, phase: null, error: null };
    emit();
    return run.promise;
  }

  /**
   * 作废在途连签（登出 / 换 master）：钱包请求可能永远不回，不能让它一直占着 single-flight——
   * 否则重连后再点 Enable Trading 拿到的还是那个挂死的旧 Promise。在途调用方立即拿到 false；
   * 旧流程晚到的结果经 `isCurrent` 丢弃：晚回的签名不提交上链、不写回会话、不再拉起后续签名。
   */
  function abandonEnableTrading(): void {
    const run = enableTradingRun;
    enableTradingRun = null;
    store.enable = IDLE_ENABLE;
    run?.abandon();
  }

  function cancelEnableTrading(): void {
    if (!enableTradingRun) return;
    if (store.enable.phase !== "switchingChain" && store.enable.phase !== "awaitingSignature")
      return;
    abandonEnableTrading();
    emit();
    void refresh();
  }

  async function runBuilderFee(maxFeeRate: string): Promise<void> {
    store.builderFee = { pending: true, error: null };
    emit();
    try {
      await masterExchange().approveBuilderFee({ maxFeeRate, builder: builderAddress });
      store.builderFee = IDLE_COMMAND;
      emit();
      await refresh();
    } catch (err) {
      store.builderFee = { pending: false, error: toError(err) };
      emit();
    }
  }

  function abandonIfSwitchingMaster(nextMasterKey: string | null): void {
    if (
      enableTradingRun &&
      nextMasterKey !== null &&
      nextMasterKey !== enableTradingRun.masterKey
    ) {
      abandonEnableTrading();
    }
  }

  return {
    enableTrading,
    cancelEnableTrading,
    abandonEnableTrading,
    abandonIfSwitchingMaster,
    approveBuilderFee: () => runBuilderFee(network.getBuilderMaxFeeRate()),
    revokeBuilderFee: () => runBuilderFee("0%"),
    nextMasterNonce: nextNonce,
  };
}
