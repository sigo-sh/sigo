/**
 * UnitOperation — Unit 跨链 operation 生命周期读模型（SIGLA-294 AC5 的可恢复追踪）。
 *
 * 状态机与字段来自官方 `/operations/:address`，金额字段本就是 string，原样保留不落 number。
 * https://docs.hyperunit.xyz/developers/api/operations
 *
 * 追踪不依赖任何本地进度状态：operation 挂在用户地址上，刷新 / 换设备后重新读同一个
 * endpoint 即可复原——这正是「可恢复地追踪至 terminal state」的实现方式。
 */
export type UnitOperationPhase =
  "discovered" | "in-progress" | "queued" | "completed" | "failed" | "unknown";

/** ACL 归一化后的 operation（只保留本 context 会用到的字段）。 */
export interface UnitOperationRecord {
  readonly operationId: string;
  readonly state: string;
  readonly asset: string;
  readonly sourceChain: string;
  readonly destinationChain: string;
  readonly sourceAmount: string;
  readonly destinationFeeAmount: string;
  readonly sourceTxHash: string;
  readonly destinationTxHash: string;
  readonly opCreatedAt: string;
}

const PHASE_BY_STATE: Readonly<Record<string, UnitOperationPhase>> = {
  sourceTxDiscovered: "discovered",
  waitForSrcTxFinalization: "in-progress",
  buildingDstTx: "in-progress",
  signTx: "in-progress",
  broadcastTx: "in-progress",
  waitForDstTxFinalization: "in-progress",
  readyForWithdrawQueue: "queued",
  queuedForWithdraw: "queued",
  done: "completed",
  failure: "failed",
};

/** 未知 state 落 `unknown` 且**不算终态**——上游加了新状态时不能被误读成「已完成」。 */
export function unitOperationPhase(state: string): UnitOperationPhase {
  return PHASE_BY_STATE[state] ?? "unknown";
}

export function isUnitOperationTerminal(phase: UnitOperationPhase): boolean {
  return phase === "completed" || phase === "failed";
}

export interface UnitOperationFilter {
  readonly asset: string;
  readonly destinationChain: string;
}

/**
 * 挑出该资产 / 目的链下**最近**一条 operation 作为追踪对象：
 * 未到终态的优先（用户正在等的那一笔），全终态时取最新一条。
 */
export function trackableUnitOperation(
  operations: readonly UnitOperationRecord[],
  filter: UnitOperationFilter,
): UnitOperationRecord | null {
  const matches = operations
    .filter(
      (operation) =>
        operation.asset.toUpperCase() === filter.asset.toUpperCase() &&
        operation.destinationChain === filter.destinationChain,
    )
    .sort((left, right) => right.opCreatedAt.localeCompare(left.opCreatedAt));

  const pending = matches.find(
    (operation) => !isUnitOperationTerminal(unitOperationPhase(operation.state)),
  );
  return pending ?? matches[0] ?? null;
}
