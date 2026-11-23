// 紧凑数量级格式化（不带货币符号）—— BigNumber → "1.31B"/"512.00M"/"845.0K"/"999"；小数点经数字门面跟偏好档（ADR-0168）。
// 档位/小数位对照设计稿 data.jsx fmt.compact；`compactUsd` 是它加 `$` 前缀的那一层。
// 金融硬规则：全程 BigNumber 比较/缩放，不 toNumber() 再乘除、不 Math.* 做精度。
import type BigNumber from "bignumber.js";

import { withThousands } from "@sigla/shared-kernel";

/** 缺失 / 非有限值的展示占位（不臆造 0）。 */
export const COMPACT_DASH = "—";

const BILLION = 1e9;
const MILLION = 1e6;
const THOUSAND = 1e3;

/** 数量级 BigNumber → 紧凑串；缺失/非有限 → {@link COMPACT_DASH}。 */
export function compactAmount(value: BigNumber): string {
  if (!value.isFinite()) return COMPACT_DASH;
  const sign = value.isNegative() ? "-" : "";
  const abs = value.abs();

  /* eslint-disable quote-format-gate/no-manual-quote-rounding -- 紧凑量级展示：位数随量级变（0/1/2 + B/M/K 后缀），不是四门的定长 2dp 口径 */
  if (abs.gte(BILLION)) return `${sign}${withThousands(abs.dividedBy(BILLION).toFixed(2))}B`;
  if (abs.gte(MILLION)) return `${sign}${withThousands(abs.dividedBy(MILLION).toFixed(2))}M`;
  if (abs.gte(THOUSAND)) return `${sign}${withThousands(abs.dividedBy(THOUSAND).toFixed(1))}K`;
  return `${sign}${withThousands(abs.toFixed(0))}`;
  /* eslint-enable quote-format-gate/no-manual-quote-rounding -- 紧凑量级段结束 */
}
