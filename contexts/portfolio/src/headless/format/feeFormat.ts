// Portfolio 费率 / 折扣 / 返佣的展示口径（两壳共用，ADR-0331 §1）。
//
// 金额一律走 kernel 四门（ADR-0132）：本面全是只读对账列，不参与提交；百分比是无量纲值，走 `formatRatioPercent`。
import BigNumber from "bignumber.js";

import { formatPercent, formatRatioPercent, safeBN, withThousands } from "@sigla/shared-kernel";

/** HL decimal fee ratio → 四位百分比；缺失或非法值不伪造成 0，印 `placeholder`（web 默认 `--`，mobile 传 `—`）。 */
export function formatFeeRate(value: string | undefined, placeholder = "--"): string {
  if (value === undefined || value === "") return placeholder;
  const rate = new BigNumber(value);
  return rate.isFinite() ? `${withThousands(formatRatioPercent(rate, 4))}%` : placeholder;
}

/** Fee Schedule 档位表 14D Volume 边界：整数美元 + 千分位（官方 `$5,000,000`）。 */
export function formatFeeVolumeBound(value: BigNumber): string {
  // eslint-disable-next-line quote-format-gate/no-manual-quote-rounding -- 档位边界是 HL 下发的整数美元常量（非账户金额），官方不印小数位
  return `$${withThousands(value.toFixed(0))}`;
}

/** Maker Rebate 表 14D maker volume share 下限：0–1 小数 → 两位百分比（官方 `0.50%`）。 */
export function formatRebateShare(value: BigNumber): string {
  return `${formatRatioPercent(value, 2)}%`;
}

/** staking 折扣比例 → 整百分比（官方 `5%` / `40%`，不补小数位）。 */
export function formatDiscountPercent(value: BigNumber): string {
  return `${withThousands(formatRatioPercent(value, 0))}%`;
}

/** HYPE 数量：官方 `0.10000000 HYPE staked` 口径，固定 8 位小数。 */
export function formatStakedHype(value: string): string {
  // eslint-disable-next-line quote-format-gate/no-manual-quote-rounding -- HYPE 数量按官方固定 8 位展示（`0.10000000 HYPE staked`），不是 quote 金额
  return safeBN(value).toFixed(8);
}

/** Maker Rebate 表返佣率：小数 → 三位百分比（官方 `-0.001%`，比费率表少一位）。 */
export function formatRebateRate(value: string): string {
  return `${formatRatioPercent(value, 3)}%`;
}

/**
 * Volume History 脚注的 14D maker volume share（裸串，句子里自带 `%`）。
 * 分母为 0（无历史 / 全 0 量）时 calculator 返回 undefined——展示 `0.00`，不伪造成 `NaN`/`Infinity`、
 * 也不用 `--` 断句（脚注是完整句子，`-- %` 比 `0.00%` 更突兀）。
 */
export function formatMakerVolumeShare(value: BigNumber | undefined): string {
  if (value === undefined) return "0.00";
  return formatPercent(value, 2);
}
