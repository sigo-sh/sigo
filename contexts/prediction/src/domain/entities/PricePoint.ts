/**
 * PricePoint — 概率历史图的一个采样点（CLOB `/prices-history` 的 `{t,p}` 归一化）。见 CONTEXT.md §PricePoint。
 *
 * `t` = unix **秒**（时间戳，非金融值，留 number 作图轴用）；`probability` ∈ 0..1（= 市场隐含概率，
 * BigNumber——图上 `toNumber` 作几何、delta 派生走 calculator）。
 */
import type BigNumber from "bignumber.js";

export interface PricePoint {
  /** unix 秒时间戳。 */
  readonly t: number;
  /** 该时刻的隐含概率 ∈ 0..1。 */
  readonly probability: BigNumber;
}
