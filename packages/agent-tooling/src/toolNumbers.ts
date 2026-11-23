import BigNumber from "bignumber.js";

import { safeBN, type Numeric } from "@sigla/shared-kernel/server";

// 给 LLM 的数字出口（SIGLA-1643「输出形状」）：只做**精度落地**，不做任何派生——派生值由各 context 的 domain
// 公式算好再进这里。舍入一律 ROUND_HALF_UP（与 App 账户卡的四舍五入一致）；-0 归 0，免得模型照抄出「-0.00」。

const USD_DP = 2;
const PCT_DP = 4;

function fixed(value: BigNumber, dp: number): string {
  const out = value.toFixed(dp, BigNumber.ROUND_HALF_UP);
  return /^-0(\.0+)?$/.test(out) ? out.slice(1) : out;
}

/** USD 金额，2 位。 */
export function toUsd(value: Numeric): string {
  return fixed(safeBN(value), USD_DP);
}

/** 小数比率 → 百分数（× 100），4 位。 */
export function ratioToPct(ratio: Numeric): string {
  return fixed(safeBN(ratio).multipliedBy(100), PCT_DP);
}

/** 已经是百分数的值（如 portfolio 摘要的 `…Pct`）只落精度，4 位。 */
export function toPct(percent: Numeric): string {
  return fixed(safeBN(percent), PCT_DP);
}

/**
 * 价格 / 数量保留 HL 原值的**全部精度**（不舍入、不按 tick 重排），只规范成普通十进制：去指数、去无意义的尾 0
 *（wire `"80255.0"` → `"80255"`）。实体里已是 BigNumber 的字段与 wire 串同一出口，模型看到的形态一致。
 */
export function hlDecimal(value: Numeric): string {
  return safeBN(value).toFixed();
}
