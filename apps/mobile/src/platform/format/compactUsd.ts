// 紧凑 USD 成交额格式化（mobile-markets-screen issue 02）—— BigNumber → "$1.31B"/"$512.00M"/"$845.0K"/"$xxx"。
// 纯展示层格式化（金融派生在 Ticker entity；此处只加货币符号，不参与金融算术）。
// 档位阶梯与小数位的单一来源是 `compactAmount`（不带 `$` 的那一层），本文件只负责 `$` 的位置：
// 负值是 `-$2.50B`（符号在货币符号前）。
import type BigNumber from "bignumber.js";

import { COMPACT_DASH, compactAmount } from "./compactAmount";

/** 成交额 BigNumber → 紧凑 USD 串；缺失/非有限 → "—"（不臆造 0）。 */
export function compactUsd(value: BigNumber): string {
  const compact = compactAmount(value);
  if (compact === COMPACT_DASH) return compact;
  return compact.startsWith("-") ? `-$${compact.slice(1)}` : `$${compact}`;
}
