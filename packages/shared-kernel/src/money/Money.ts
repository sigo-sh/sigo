/**
 * Money — 全程 BigNumber 金融算术的**入口守卫（ACL parse），非值对象**（Shared Kernel）。
 *
 * ⚠️ 名叫 Money 但**没有 value object**——只有把脏 `string|number` parse 成 BigNumber 的
 * 三守卫。这是刻意的：域层（`domain/entities`/`calculators`/`application`）用 BigNumber 做
 * 算术是 **intended substrate**（宪法强制、lint 兜底），**不是「泄漏」**，无需 VO 包裹。
 * 真 Money VO（只锁 USDC quote 维度）+ branded Price/Size 量类型仍 **defer**（quote 展示格式化
 * 那一半已被 ADR-0132 采纳落地），未满足的重启触发条件见 ADR-0132「被否决的方案」。
 *
 * 金额 / 价格 / 数量 / 保证金 / PnL / 手续费的 `+ - * /` 全程 BigNumber，
 * 接 `string | number` 金融值的入口必加 `safeBN` 三守卫。
 * 见 CONTEXT.md「Money / BigNumber 金融算术」。
 */
import BigNumber from "bignumber.js";

export type Numeric = string | number | BigNumber;
export type NumericInput = Numeric | null | undefined;

/**
 * safeBN 三守卫 —— NaN / 空串 / null|undefined 等价 0；合法数值原样。
 *
 * - NaN 守卫：`BigNumber("abc")` 是 NaN（不是 0），漏守卫会让 `NaN.toFixed()` 泄漏 "NaN" 到 UI
 * - 空串守卫：`v === ""` 等价 0
 * - null/undefined 守卫：等价 0
 */
export function safeBN(v: NumericInput): BigNumber {
  if (v === null || v === undefined || v === "") return new BigNumber(0);
  if (BigNumber.isBigNumber(v)) {
    return v.isNaN() ? new BigNumber(0) : v;
  }
  const bn = new BigNumber(v);
  return bn.isNaN() ? new BigNumber(0) : bn;
}

/**
 * safeBNNullable —— safeBN 的「缺省即 null」变体：NaN / 空串 / null|undefined → `null`（而非 0）。
 *
 * 用于协议层语义上可缺省的字段（如 HL `liquidationPx`、`midPx`），
 * "没有值" 与 "值为 0" 必须区分，不能用 safeBN 把缺省吞成 0。
 */
export function safeBNNullable(v: NumericInput): BigNumber | null {
  if (v === null || v === undefined || v === "") return null;
  if (BigNumber.isBigNumber(v)) {
    return v.isNaN() ? null : v;
  }
  const bn = new BigNumber(v);
  return bn.isNaN() ? null : bn;
}
