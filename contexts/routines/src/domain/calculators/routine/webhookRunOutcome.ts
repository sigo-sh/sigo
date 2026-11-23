import type { RunStatus } from "@sigla/agent-tooling";

// webhook Run 的结局（ADR-0305 §8，SIGLA-2446）：Run 收尾时按本 Run 的审批（venue 写是交易执行环境审批的投影，SIG-88）判，决定推哪一句结局。
//
// - 本 Run 建过要人审的卡（venue 写 / 对外写 / 改部署…，`decidedBy` 不是 `policy`）⇒ `approval`：审批推送当场已叫过人，结局不再推
//  （同一封来件只叫人一次）。
// - 有一笔写已挂上 / 成交（策略放行的审批执行成功），或停在执行中 / 结案为「提交结果不明」（可能已上链，只能回读）⇒ `executed`。
// - 调过 venue 写 tool（被闸硬拒、参数不成立、执行失败），一笔没出去 ⇒ `not_executed`。
// - 都没有：Run 失败 ⇒ `failed`，否则 `done`（被用户停掉的 Run 也算 `done`——人就在线程里）。
//
// 动钱优先于 Run 状态：Run 中途失败但已下出去的单照样推 `executed`（不受冷却，用户必须知道钱动了）。

/** 本 Run 建的一条审批的判结局所需字段（核心的 `Approval` 满足它；venue 写是执行环境审批的投影）。 */
export interface WebhookRunApproval {
  readonly kind: string;
  readonly decidedBy: string | null;
  readonly status: string;
  readonly result: unknown;
}

export interface WebhookRunLedger {
  readonly runStatus: RunStatus;
  /** 本 Run 建的全部审批（按 `sourceRunId`）。 */
  readonly approvals: readonly WebhookRunApproval[];
  /** 本 Run 调过几次 venue 写 tool（含被闸硬拒、没建审批的）。 */
  readonly venueWriteCalls: number;
}

/** webhook Run 的结局（与 notifications 契约的 `WebhookRunOutcome` 同值）。 */
export type WebhookRunOutcome = "executed" | "not_executed" | "done" | "failed";

export type WebhookRunVerdict = WebhookRunOutcome | "approval";

export function webhookRunOutcomeOf(ledger: WebhookRunLedger): WebhookRunVerdict {
  if (ledger.approvals.some((approval) => approval.decidedBy !== "policy")) return "approval";
  const autoWrites = ledger.approvals.filter((approval) => approval.kind === "venue_write");
  if (autoWrites.some(mayHaveMovedMoney)) return "executed";
  if (autoWrites.length > 0 || ledger.venueWriteCalls > 0) return "not_executed";
  return ledger.runStatus === "failed" ? "failed" : "done";
}

/** 执行成功、还卡在执行中（驱逐打断、待回读），或结案为「提交结果不明」（`submission_unresolved`）：钱可能已经动了。 */
function mayHaveMovedMoney(approval: Pick<WebhookRunApproval, "status" | "result">): boolean {
  if (approval.status === "executed" || approval.status === "approved") return true;
  const { result } = approval;
  return (
    approval.status === "failed" &&
    typeof result === "object" &&
    result !== null &&
    (result as { error?: unknown }).error === "submission_unresolved"
  );
}
