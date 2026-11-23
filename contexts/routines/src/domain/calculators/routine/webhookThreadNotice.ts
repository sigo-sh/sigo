import type { WebhookDayNoticeKind } from "../../value-objects/routine/webhookDelivery";

// 线程顶部的 webhook 系统提示（ADR-0305 §8，SIGLA-2446）：一条 Routine 今天出过几种「每日首次」提示，线程只挂最要紧的一条——日量顶满是安全
// 提示（地址可能泄露）> 队列满被拒（来件比 Run 快）> 过期丢弃。明细都在该 Routine 的投递记录里。

const SEVERITY: readonly WebhookDayNoticeKind[] = ["daily_limit", "busy", "stale"];

export function webhookThreadNoticeOf(
  todayNotices: readonly WebhookDayNoticeKind[],
): WebhookDayNoticeKind | null {
  return SEVERITY.find((kind) => todayNotices.includes(kind)) ?? null;
}
