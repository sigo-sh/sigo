/**
 * Trailing Stop 值对象 —— HL 原生 `trailingStop` action 的回撤（retracement）判别联合。
 *
 * 契约判官是 `.scratch/hl-trailing-stop/FINDINGS.md`（SIGLA-540 testnet 实测，2026-09-05）：
 * 官方 gitbook 至今未发布该 action，实测 wire 的 `retracement` 是二选一的 tagged union
 * —— `{ "pct": "20.0000%" }`（百分比，字符串**带 `%` 后缀、4 位小数**）或
 * `{ "px": "300" }`（USDC 绝对价差，裸串）。两档在表单上是同一个数字输入 + 单位下拉。
 *
 * 只承载语义（哪一档 + 用户填的数），**不承载 wire 串**——`"20.0000%"` 的成型在 wire 边界
 * 一次完成（`trailingRetracementWire`），全程 string/BigNumber，不经 number 中转。
 */

/** 回撤输入单位：百分比 / USDC 绝对价差（官方表单的单位下拉两档）。 */
export type TrailingRetracementUnit = "percent" | "absolute";

/** 回撤判别联合 —— 对应 HL wire 的 `retracement.pct` / `retracement.px` 两支。 */
export type TrailingRetracement =
  | { readonly kind: "percent"; readonly percent: string }
  | { readonly kind: "absolute"; readonly priceDelta: string };
