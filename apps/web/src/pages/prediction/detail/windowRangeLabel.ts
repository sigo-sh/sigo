/**
 * Outcome 卡的**窗口区间**读数：`Jul 28, 9:55 – 10:00 PM`（票 06）。
 *
 * **本地时区、无时区缀**——与同页的 `Ends` / 倒计时 / chip 标签同口径（PRD D9a：同页两种时区
 * 并存才是真实误读源）。格式化走 `Intl`，**不进 catalog**（时间不是文案）。
 *
 * 用 `formatRange` 而不是「两次 format 中间加连字符」：同一天的窗口它会自动把重复的日期折掉
 * （`Jul 28, 9:55 – 10:00 PM`），跨日的 daily 窗口它会自动把两端的日期都补出来——
 * 这套折叠规则是 per-locale 的，自己拼必然在某个 locale 上拼错。
 *
 * 任一端缺失 / 非法 → `null`：卡上显 `—`，**不渲半截区间**（降级是一等公民，US 25）。
 */
export function formatWindowRange(startMs: number | null, endMs: number | null): string | null {
  if (startMs === null || endMs === null) return null;
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return null;
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).formatRange(startMs, endMs);
}
