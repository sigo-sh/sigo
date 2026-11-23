/**
 * DepositFlow — 充值流程读模型（ADR-0155；术语见 funds CONTEXT.md「充值流程（Deposit Flow）」）。
 *
 * 一次 Deposit 从发起到入账的生命周期：`signing` → `crediting` → `credited`；`slow` 不落盘，
 * 由 `depositFlowPhase` 按 `submittedAt` 派生（`crediting` 超出该 route 的常规时长），不是终态。
 * 来源链 tx 回滚则 `crediting` → `reverted`（资金未动，等用户确认后结束；ADR-0158 决策 4）。
 * Flow 属于 master 账户，不属于弹窗；持久化与分键在 headless store，本文件只放纯推进规则。
 *
 * 金额一律字符串（JSON 可序列化、不丢精度），算术时再进 BigNumber。
 */

/**
 * 走 Deposit Flow 的 USDC 路线：Arbitrum 两条「向 HL bridge 转入 USDC」（ADR-0155 决策 6）+
 * HyperEVM → HyperCore（ADR-0158）。
 */
export type DepositFlowRouteId = "cctp" | "legacy-bridge" | "hyperevm";

/** 来源网络：Arbitrum 两条路线从 Arbitrum 发出，HyperEVM 路线从 HyperEVM 发出。 */
export type DepositFlowSourceNetwork = "arbitrum" | "hyperevm";

/**
 * 资金怎么进的来源链：
 * - `wallet`：用户在自己的钱包里签名转出（external），先经 `signing` 再上链。
 * - `receive-address`：用户往 embedded 收款地址转账，由自动桥（ADR-0043 B1）静默签桥，
 *   没有签名阶段，桥 tx 上链即进 `crediting`（ADR-0155 决策 5）。
 */
export type DepositFlowOrigin = "wallet" | "receive-address";

/** 落盘的阶段。 */
export type DepositFlowStage = "signing" | "crediting" | "credited" | "reverted";

/**
 * 签名阶段的子步骤（ADR-0158 决策 3）：HyperEVM USDC 在 allowance 不足时要先签 `approve` 再签
 * `deposit`，两次钱包确认须如实逐步呈现。单签（Arbitrum 路线 / allowance 已够）时 Flow 的
 * `signingStep` 字段为 `null`。
 */
export type DepositFlowSigningStep = "approve" | "deposit";

/** 对外展示的阶段 = 落盘阶段 + 派生的 `slow`。 */
export type DepositFlowPhase = DepositFlowStage | "slow";

/** Arbitrum 路线 `crediting` 超过它即 `slow`（ADR-0155 决策 3）。 */
export const DEPOSIT_FLOW_SLOW_AFTER_MS = 180_000;

/**
 * HyperEVM 路线的 `slow` 阈值：testnet 实测入账与 HyperEVM 出块同一秒内
 * （docs/spikes/hl-hyperevm-deposit-ledger-shape/FINDINGS.md），1 分钟未到账已明显异常。
 */
const HYPEREVM_DEPOSIT_SLOW_AFTER_MS = 60_000;

/** `crediting` 转 `slow` 的阈值按 route 取（ADR-0158 决策 5）。 */
export function depositFlowSlowAfterMs(routeId: DepositFlowRouteId): number {
  return routeId === "hyperevm" ? HYPEREVM_DEPOSIT_SLOW_AFTER_MS : DEPOSIT_FLOW_SLOW_AFTER_MS;
}

/**
 * `crediting` 期间 HL 账本 HTTP 补查的间隔（SIGLA-953）：WS 推送会静默丢失，补查才是到账判据的兜底，
 * 一直查到 Flow 离开 `crediting`。HyperEVM 秒级入账，3 s 一轮；Arbitrum 路线（CCTP testnet 实测约 9 s、
 * Legacy 约 1 分钟）常规窗口内 5 s 一轮，进入 `slow` 后放缓到 30 s，不为迟到的那笔长期压 HL info 配额。
 */
export function depositFlowLedgerPollMs(
  routeId: DepositFlowRouteId,
  submittedAt: number,
  nowMs: number,
): number {
  if (routeId === "hyperevm") return 3_000;
  return nowMs - submittedAt > depositFlowSlowAfterMs(routeId) ? 30_000 : 5_000;
}

/**
 * 常规到账时长档位（展示用，ADR-0158 决策 5）：HyperEVM 秒级、Arbitrum 约 1 分钟。与 `slow` 阈值同源，
 * 壳只按档位选文案，不自己判 route。
 */
export type DepositFlowCreditEta = "seconds" | "aboutAMinute";

export function depositFlowCreditEta(routeId: DepositFlowRouteId): DepositFlowCreditEta {
  return routeId === "hyperevm" ? "seconds" : "aboutAMinute";
}

/** 匹配上的 HL 账本条目。`ledgerHash` 只作内部去重，不向用户展示（SIGLA-926 Further Notes）。 */
export interface DepositFlowCredit {
  readonly ledgerHash: string;
  /** 账本实际到账额（CCTP 为扣 Circle fee 后）。 */
  readonly amount: string;
  readonly time: number;
}

export interface DepositFlowIntent {
  /** 用户提交额（USDC）。 */
  readonly amount: string;
  readonly asset: string;
  readonly sourceNetwork: DepositFlowSourceNetwork;
  readonly routeId: DepositFlowRouteId;
  readonly origin: DepositFlowOrigin;
  /** 该路线允许的最大手续费（CCTP 为 Circle `maxFee`，Legacy / HyperEVM 为 `"0"`）；CCTP 金额匹配的下界用。 */
  readonly maxFeeUsdc: string;
  /**
   * HyperEVM 路线入账 `spotTransfer` 的来源 HyperCore system address（该资产的 system address，
   * USDC 为 `0x2000…0000`）；其余路线为 `null`。
   */
  readonly coreSystemAddress: `0x${string}` | null;
}

export interface DepositFlowSubmission {
  /** 来源链（Arbitrum / HyperEVM）上的充值 tx。 */
  readonly txHash: `0x${string}`;
  /** 客户端记录的提交时刻（ms）。 */
  readonly submittedAt: number;
}

export type DepositFlow =
  | (DepositFlowIntent & {
      readonly stage: "signing";
      readonly signingStep: DepositFlowSigningStep | null;
    })
  | (DepositFlowIntent & DepositFlowSubmission & { readonly stage: "crediting" })
  | (DepositFlowIntent &
      DepositFlowSubmission & { readonly stage: "credited"; readonly credit: DepositFlowCredit })
  | (DepositFlowIntent & DepositFlowSubmission & { readonly stage: "reverted" });

export type CreditingDepositFlow = Extract<DepositFlow, { stage: "crediting" }>;

export type DepositFlowEvent =
  /** 签名阶段切到下一次钱包确认（HyperEVM：approve → deposit）。 */
  | { readonly type: "signingStep"; readonly step: DepositFlowSigningStep }
  | { readonly type: "submitted"; readonly txHash: `0x${string}`; readonly submittedAt: number }
  /** 钱包拒签 / 提交前失败：没有资金移动，Flow 结束。 */
  | { readonly type: "rejected" }
  | { readonly type: "credited"; readonly credit: DepositFlowCredit }
  /** 来源链 tx receipt 为 reverted：资金未动，Flow 转失败终态。 */
  | { readonly type: "sourceReverted" }
  /** 用户在已到账 / 回滚页确认（Start trading / Deposit more / Try again）。 */
  | { readonly type: "finished" };

export function beginDepositFlow(intent: DepositFlowIntent): DepositFlow {
  return { ...intent, stage: "signing", signingStep: null };
}

/**
 * 不经 Flow 签名阶段的来源（自动桥；USDT 兑换的 deposit 那一步，签名进度归兑换自己）：
 * tx 上链即建 Flow，直接进 `crediting`。
 */
export function submittedDepositFlow(
  intent: DepositFlowIntent,
  submission: DepositFlowSubmission,
): DepositFlow {
  return { ...intent, ...submission, stage: "crediting" };
}

/**
 * 阶段推进。返回 `null` = Flow 结束；不合法的越级事件原样返回（同一引用），
 * 例如 tx 已上链后不能再被「拒签」结束，签名阶段不能直接跳到已到账。
 */
export function advanceDepositFlow(flow: DepositFlow, event: DepositFlowEvent): DepositFlow | null {
  switch (event.type) {
    case "signingStep":
      return flow.stage === "signing" ? { ...flow, signingStep: event.step } : flow;
    case "submitted": {
      if (flow.stage !== "signing") return flow;
      const { signingStep: _signingStep, ...intent } = flow;
      return {
        ...intent,
        stage: "crediting",
        txHash: event.txHash,
        submittedAt: event.submittedAt,
      };
    }
    case "rejected":
      return flow.stage === "signing" ? null : flow;
    case "credited":
      return flow.stage === "crediting"
        ? { ...flow, stage: "credited", credit: event.credit }
        : flow;
    case "sourceReverted":
      return flow.stage === "crediting" ? { ...flow, stage: "reverted" } : flow;
    case "finished":
      return flow.stage === "credited" || flow.stage === "reverted" ? null : flow;
  }
}

/** 展示阶段：`crediting` 且距提交超过该 route 的阈值即 `slow`（恰好等于阈值仍是 `crediting`）。 */
export function depositFlowPhase(flow: DepositFlow, nowMs: number): DepositFlowPhase {
  if (flow.stage !== "crediting") return flow.stage;
  return nowMs - flow.submittedAt > depositFlowSlowAfterMs(flow.routeId) ? "slow" : "crediting";
}

/**
 * 当前 Flow 是否挡住再发起一笔充值（自动桥等不经表单的来源）：同一账户至多一条进行中的 Flow，
 * 新 Flow 会顶掉尚未到账的那条；已到账 / 已回滚（或没有 Flow）才放行。
 */
export function depositFlowBlocksNewDeposit(phase: DepositFlowPhase | null): boolean {
  return phase !== null && phase !== "credited" && phase !== "reverted";
}

/** `crediting` 转 `slow` 的时刻（ms）；其他阶段 `null`。供 UI 定时重渲染。 */
export function depositFlowSlowAt(flow: DepositFlow): number | null {
  return flow.stage === "crediting"
    ? flow.submittedAt + depositFlowSlowAfterMs(flow.routeId) + 1
    : null;
}
