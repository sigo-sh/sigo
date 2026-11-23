// 本群举报队列（ADR-0282 §5，SIGLA-2329）的领域常量：自建群 staff 面板的 Handled 分区只看近 30 天处理过的。

/** Handled 分区的时间窗（设计稿「Reports handled in the last 30 days」）。 */
export const GROUP_REPORT_HANDLED_WINDOW_MS = 30 * 86_400_000;

/** Handled 分区的起点（ISO）：`nowMs` 往前一个时间窗。 */
export function groupReportHandledSince(nowMs: number): string {
  return new Date(nowMs - GROUP_REPORT_HANDLED_WINDOW_MS).toISOString();
}
