// 对外写的执行账本（ADR-0290 §5，语义同 venue 写的执行账本 ADR-0218 §6）：一张 `external_write` 审批至多一次尝试，状态迁移与
// venue 写同形（本 context 自带一份，不 import trade-execution）——`submitted` 在发请求**前一刻**置位，之后任何结局（含 DO 被驱逐）都可能已在对方生效，只能如实报「结果不明」
//（`unresolved`），永不重发；`pending` 才能确定没发出。

//   pending ──submit──▶ submitted ──settle──▶ settled
//      │                          └──unresolve──▶ unresolved
//      └──settle（确定没发出）──▶ settled
export const EXTERNAL_WRITE_EXECUTION_STATUSES = [
  "pending",
  "submitted",
  "settled",
  "unresolved",
] as const;
export type ExternalWriteExecutionStatus = (typeof EXTERNAL_WRITE_EXECUTION_STATUSES)[number];

export type ExternalWriteExecutionEvent = "submit" | "settle" | "unresolve";

/** 非法迁移回 null（调用方按「已被别处推进」处理）。 */
export function nextExternalWriteExecution(
  from: ExternalWriteExecutionStatus,
  event: ExternalWriteExecutionEvent,
): ExternalWriteExecutionStatus | null {
  switch (event) {
    case "submit":
      return from === "pending" ? "submitted" : null;
    case "settle":
      return from === "pending" || from === "submitted" ? "settled" : null;
    case "unresolve":
      return from === "submitted" ? "unresolved" : null;
  }
}

export interface ExternalWriteExecution {
  readonly approvalId: string;
  readonly botId: string;
  readonly connectionId: string;
  readonly status: ExternalWriteExecutionStatus;
  /** settled / unresolved 的结论（执行结果形状，只含对方对象 id，不含正文）。 */
  readonly outcome: unknown;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly submittedAt: string | null;
}
