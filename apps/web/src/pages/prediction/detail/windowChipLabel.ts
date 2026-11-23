import type { CryptoCadence } from "@sigla/prediction";

/**
 * Instance strip 的 chip 标签：**窗口终点**，本地时区、**无时区缀**（PRD D2/D9a）。
 *
 * 🔴 **`endMs` 只能来自服务端回的窗口终点，不许从 slug 后缀反推**——后缀在 epoch 三档指起点、
 * 在 1H 指起点小时、在 daily 指终点日（D7a），反推必然在某一档错整整一个 cadence。
 *
 * daily 档标**日期**（`Jul 28`）而非时刻（D4/US 27）：一天一盘时「12:00 PM」这个读数毫无信息量，
 * 一行四格全一样。其余四档标时刻（`9:50 PM`）。格式化走 `Intl`，**不进 catalog**（时间不是文案）。
 *
 * ⚠️ **daily 档在东八区这类时区会显成「次日」**（窗口终点恒为 ET 12:00pm = 16:00Z ⇒ UTC+8 的 0:00
 * 已是次日），于是 chip 上的日期与 Polymarket 给这盘取的名字（`…-on-july-28-2026`）差一天。
 * 这是 D9a 与 D4 相撞的地方，取舍是**同页自洽优先**：本页的 `Ends` 与倒计时全是本地时间
 * （D9a 的理由原句是「同页两种时区并存才是真实误读源」），chip 若改标 ET 就会与它们打架。
 * ∴ 一律本地时区，与 `formatEndDate` 同口径——这条由 `windowChipLabel.test.ts` 钉住。
 */
export function formatWindowChipLabel(endMs: number, cadence: CryptoCadence | null): string {
  const date = new Date(endMs);
  if (Number.isNaN(date.getTime())) return "—";
  return cadence === "daily"
    ? new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(date)
    : new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(date);
}
