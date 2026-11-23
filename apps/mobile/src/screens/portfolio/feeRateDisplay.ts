// Fees 屏的费率展示口径（SIGLA-788）—— 账户层费率总览用 4 位百分比，对齐 HL 官方 Portfolio「Fees (Taker / Maker)」。
// 口径本体在 `@sigla/portfolio/shell` 的 `formatFeeRate`（两壳共用，ADR-0331）；本文件只定 mobile 的缺值占位 `—`。
// 下单面（3 位）走 `screens/trade/feeRatePresentation`，两处位数不同是两个官方面各自的口径，不合并。
import { formatFeeRate } from "@sigla/portfolio/shell";

const DASH = "—";

export function formatAccountFeeRate(rate: string | undefined): string {
  return formatFeeRate(rate, DASH);
}
