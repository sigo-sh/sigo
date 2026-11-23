/**
 * CoreEvmTransferFlow — 账户内划转流程读模型（ADR-0238；术语见 funds CONTEXT.md「账户内划转流程」）。
 *
 * 一次 Core ↔ EVM 划转从签名到落到目的侧的生命周期：`signing` → `processing` → `arrived` | `failed`。
 * 它是同一 master 在 HyperCore Spot 与同地址 HyperEVM 之间搬钱，不是提现也不是入金（ADR-0158 / 0159 决策 1），
 * 所以单独成一个流程，不进 Deposit / Withdrawal Flow，也不占它们的名额。
 *
 * 到账判据（docs/spikes/hl-core-evm-transfer-system-tx/FINDINGS.md）：
 * - Spot→EVM：HyperEVM 上该资产 system address 发起的 system tx 打到 master（ERC-20 / USDC = linked contract 的
 *   `transfer(master, amount)`；HYPE = `0x2222…` 原生转账）。system tx 的执行状态读不到（结论 4），匹配后由读源
 *   以 system address 为 `from` 再模拟一次同一调用：会 revert 即 `arrivalHeld`（派生 `unverified`），不宣称到账。
 * - EVM→Spot：用户 tx 的 receipt `reverted` 即 `failed`（确定）；HyperCore 侧入账 = 账本 `spotTransfer`
 *   （system address → master，结论 6）。
 *
 * `slow` / `unverified` 不落盘，按时间与匹配结论派生。Flow 属于 master 账户，不属于弹窗；持久化与分键在 headless store。
 * 金额一律字符串（JSON 可序列化、不丢精度）。
 */
import type { CoreEvmTransferAsset } from "../CoreEvmTransferAsset";

export type CoreEvmTransferDirection = "coreToEvm" | "evmToCore";

/** 落盘的阶段（`signing` 只在内存）。 */
export type CoreEvmTransferFlowStage = "signing" | "processing" | "arrived" | "failed";

/**
 * 对外展示的阶段 = 落盘阶段 + 派生态：
 * - `slow`：`processing` 超过 `CORE_EVM_TRANSFER_SLOW_AFTER_MS` 仍在等。
 * - `unverified`：Spot→EVM 匹配到了 system tx，但复查发现同一调用会 revert——HyperEVM 侧可能没到账，
 *   让用户自行核对；用户确认后结束。
 */
export type CoreEvmTransferFlowPhase = CoreEvmTransferFlowStage | "slow" | "unverified";

/** 两个方向实测都在 1 s 内到账（FINDINGS 结论 3、6），1 分钟没到已明显异常。 */
export const CORE_EVM_TRANSFER_SLOW_AFTER_MS = 60_000;

/**
 * 超过它用户可「结束跟踪」：判据失配 / 读源长期失败时 Flow 不能永远挡着下一笔划转。取常规耗时的数量级以上
 * （同 HyperEVM 提现，ADR-0159）。不自动结束：钱可能仍会到，Flow 自己消失会诱导重复划转。
 */
export const CORE_EVM_TRANSFER_END_TRACKING_AFTER_MS = 900_000;

/** 时间下限的时钟偏差容差：客户端 `submittedAt` 与区块 / 账本时间不同源（同提现，hl-withdraw-shape §4 B）。 */
export const CORE_EVM_TRANSFER_CLOCK_SKEW_MS = 60_000;

/** Flow 记下的资产快照（关弹窗 / 刷新后不依赖壳再给资产）。地址一律小写。 */
export interface CoreEvmTransferFlowAsset {
  /** L1 名：账本 `spotTransfer.token` 的匹配键。 */
  readonly name: string;
  readonly displayName: string;
  readonly tokenIndex: number;
  readonly kind: CoreEvmTransferAsset["kind"];
  /** 该资产的 system address：Spot→EVM system tx 的 `from`，EVM→Spot 账本入账的 `user`。 */
  readonly systemAddress: string;
  /** Spot→EVM system tx 调用的 linked contract（ERC-20 / CoreDepositWallet）；HYPE native 为 `null`。 */
  readonly linkedContract: string | null;
  /** HyperEVM 侧精度（system tx 金额单位）。 */
  readonly evmWeiDecimals: number;
}

export function coreEvmTransferFlowAsset(asset: CoreEvmTransferAsset): CoreEvmTransferFlowAsset {
  const linkedContract =
    asset.kind === "erc20"
      ? asset.evmContractAddress
      : asset.kind === "coreDepositWallet"
        ? asset.coreDepositWalletAddress
        : null;
  return {
    name: asset.name,
    displayName: asset.displayName,
    tokenIndex: asset.tokenIndex,
    kind: asset.kind,
    systemAddress: asset.systemAddress.toLowerCase(),
    linkedContract: linkedContract === null ? null : linkedContract.toLowerCase(),
    evmWeiDecimals: asset.evmWeiDecimals,
  };
}

export interface CoreEvmTransferFlowIntent {
  readonly direction: CoreEvmTransferDirection;
  readonly asset: CoreEvmTransferFlowAsset;
  /** 提交额（已规范化到两侧可表示的精度）。 */
  readonly amount: string;
  /** 发起划转的 master（小写）：两侧收款人都是它。 */
  readonly master: string;
}

/** 目的侧匹配到的入账。 */
export interface CoreEvmTransferArrival {
  /** Spot→EVM：system tx hash；EVM→Spot：HL 账本条目 hash。 */
  readonly txHash: string;
  /** 区块 / 账本时间（ms）。 */
  readonly time: number;
  /** 去重键（小写）：同一笔入账不能被两条 Flow 认领。 */
  readonly claimKey: string;
}

interface SubmittedFields {
  /**
   * 发出的时刻（ms；HL 受理 `sendAsset` / EVM tx 拿到 hash 之后）：到账扫描与时间下限的锚点。
   * 不能记在开 Flow（签名前）那一刻：闸检查 + 签名确认 + 生物识别可能拖上一两分钟，锚点早于
   * 实际发出这么多块，自限预算下的前向扫描永远追不上链头（SIGLA-952 mobile 实测卡在 slow）。
   */
  readonly submittedAt: number;
  /** EVM→Spot 的用户 tx hash（Spot→EVM 是 HL action，没有 EVM tx）。 */
  readonly evmTxHash: `0x${string}` | null;
}

export type CoreEvmTransferFlow =
  | (CoreEvmTransferFlowIntent & { readonly stage: "signing" })
  | (CoreEvmTransferFlowIntent &
      SubmittedFields & {
        readonly stage: "processing";
        /** EVM→Spot 用户 tx 是否已确认上链成功；Spot→EVM 恒 `success`（没有用户 tx）。 */
        readonly evmTxStatus: "pending" | "success";
        /** Spot→EVM 匹配到 system tx 但复查会 revert：停在这里派生 `unverified`。 */
        readonly heldArrival: CoreEvmTransferArrival | null;
      })
  | (CoreEvmTransferFlowIntent &
      SubmittedFields & { readonly stage: "arrived"; readonly arrival: CoreEvmTransferArrival })
  | (CoreEvmTransferFlowIntent &
      SubmittedFields & {
        readonly stage: "failed";
        /** EVM→Spot 用户 tx 在 HyperEVM 上 revert：钱没离开 EVM（gas 照扣）。 */
        readonly reason: "evmReverted";
      });

export type CoreEvmTransferFlowEvent =
  /** HL 接受了 `sendAsset`（或在途失败、结果未知——同样交给到账判据），或 EVM tx 已发出拿到 hash。 */
  | {
      readonly type: "submitted";
      readonly evmTxHash: `0x${string}` | null;
      readonly submittedAt: number;
    }
  /** 签名前 / 签名被拒 / HL 明确拒绝：什么都没发出，Flow 撤销。 */
  | { readonly type: "abandoned" }
  | { readonly type: "evmTxConfirmed"; readonly status: "success" | "reverted" }
  | { readonly type: "arrived"; readonly arrival: CoreEvmTransferArrival }
  | { readonly type: "arrivalHeld"; readonly arrival: CoreEvmTransferArrival }
  /** 用户看完结论（到账 / 失败 / 未核实）后确认。 */
  | { readonly type: "finished" }
  | { readonly type: "trackingEnded"; readonly nowMs: number };

export function beginCoreEvmTransferFlow(intent: CoreEvmTransferFlowIntent): CoreEvmTransferFlow {
  return { ...intent, master: intent.master.toLowerCase(), stage: "signing" };
}

/** 纯推进；事件不适用于当前阶段时原样返回（调用方据引用相等判无变化）。`null` = Flow 结束。 */
export function advanceCoreEvmTransferFlow(
  flow: CoreEvmTransferFlow,
  event: CoreEvmTransferFlowEvent,
): CoreEvmTransferFlow | null {
  switch (event.type) {
    case "submitted":
      if (flow.stage !== "signing") return flow;
      return {
        ...flow,
        stage: "processing",
        submittedAt: event.submittedAt,
        evmTxHash: event.evmTxHash,
        evmTxStatus: flow.direction === "evmToCore" ? "pending" : "success",
        heldArrival: null,
      };
    case "abandoned":
      return flow.stage === "signing" ? null : flow;
    case "evmTxConfirmed": {
      if (flow.stage !== "processing" || flow.evmTxStatus !== "pending") return flow;
      if (event.status === "reverted") {
        const { evmTxStatus: _status, heldArrival: _held, ...rest } = flow;
        return { ...rest, stage: "failed", reason: "evmReverted" };
      }
      return { ...flow, evmTxStatus: "success" };
    }
    case "arrived": {
      if (flow.stage !== "processing" || flow.heldArrival !== null) return flow;
      const { evmTxStatus: _status, heldArrival: _held, ...rest } = flow;
      return { ...rest, stage: "arrived", arrival: event.arrival };
    }
    case "arrivalHeld":
      if (flow.stage !== "processing" || flow.heldArrival !== null) return flow;
      return { ...flow, heldArrival: event.arrival };
    case "finished":
      if (flow.stage === "arrived" || flow.stage === "failed") return null;
      if (flow.stage === "processing" && flow.heldArrival !== null) return null;
      return flow;
    case "trackingEnded":
      return coreEvmTransferFlowCanEndTracking(flow, event.nowMs) ? null : flow;
  }
}

type AwaitingArrivalFlow = Extract<CoreEvmTransferFlow, { stage: "processing" }>;

/** 已发出、还在等目的侧入账（没有结论）。 */
export function coreEvmTransferFlowAwaitingArrival(
  flow: CoreEvmTransferFlow,
): flow is AwaitingArrivalFlow & { readonly heldArrival: null } {
  return flow.stage === "processing" && flow.heldArrival === null;
}

/** 匹配到的入账：`arrived` 的那笔，或 `unverified` 停住的那笔；其余为 `null`。 */
export function coreEvmTransferFlowMatchedArrival(
  flow: CoreEvmTransferFlow,
): CoreEvmTransferArrival | null {
  if (flow.stage === "arrived") return flow.arrival;
  if (flow.stage === "processing") return flow.heldArrival;
  return null;
}

/** 一笔划转的结论；`ended` = Flow 没给结论就结束了（结束跟踪 / 被取代）；还没结论为 `null`。 */
export type CoreEvmTransferConclusion = "arrived" | "failed" | "unverified" | "ended";

export function coreEvmTransferFlowConclusion(
  flow: CoreEvmTransferFlow | undefined,
): CoreEvmTransferConclusion | null {
  if (flow === undefined) return "ended";
  if (flow.stage === "arrived" || flow.stage === "failed") return flow.stage;
  if (flow.stage === "processing" && flow.heldArrival !== null) return "unverified";
  return null;
}

export function coreEvmTransferFlowPhase(
  flow: CoreEvmTransferFlow,
  nowMs: number,
): CoreEvmTransferFlowPhase {
  if (flow.stage !== "processing") return flow.stage;
  if (flow.heldArrival !== null) return "unverified";
  return nowMs - flow.submittedAt >= CORE_EVM_TRANSFER_SLOW_AFTER_MS ? "slow" : "processing";
}

/** 还在等到账（没有结论）且过了结束阈值：壳出「结束跟踪」。 */
export function coreEvmTransferFlowCanEndTracking(
  flow: CoreEvmTransferFlow,
  nowMs: number,
): boolean {
  return (
    coreEvmTransferFlowAwaitingArrival(flow) &&
    nowMs - flow.submittedAt >= CORE_EVM_TRANSFER_END_TRACKING_AFTER_MS
  );
}

/** 派生态下一次变化的时刻（`slow` / 可结束跟踪）；没有待跨的阈值为 `null`。 */
export function coreEvmTransferFlowNextChangeAt(
  flow: CoreEvmTransferFlow,
  nowMs: number,
): number | null {
  if (!coreEvmTransferFlowAwaitingArrival(flow)) return null;
  const thresholds = [
    flow.submittedAt + CORE_EVM_TRANSFER_SLOW_AFTER_MS,
    flow.submittedAt + CORE_EVM_TRANSFER_END_TRACKING_AFTER_MS,
  ];
  return thresholds.find((at) => at > nowMs) ?? null;
}
