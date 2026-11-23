// Funding Comparison 的枚举 → 文案（周期 / 排序列）。词表与 web `FundingComparisonPage` / `FundingComparisonTable`
// 同 msgid 同 context，共用译文；枚举本身归 `@sigla/perps` 包根。
import { useLingui } from "@lingui/react/macro";

import type { FundingComparisonSortKey, FundingTimeHorizon } from "@sigla/perps";

export function useFundingHorizonLabels(): Record<FundingTimeHorizon, string> {
  const { t } = useLingui();
  return {
    hour: t({ message: "Hourly", context: "funding-comparison-horizon" }),
    "8hour": t({ message: "8 Hours", context: "funding-comparison-horizon" }),
    day: t({ message: "Day", context: "funding-comparison-horizon" }),
    week: t({ message: "Week", context: "funding-comparison-horizon" }),
    year: t({ message: "Year", context: "funding-comparison-horizon" }),
  };
}

export function useFundingSortLabels(): Record<FundingComparisonSortKey, string> {
  const { t } = useLingui();
  return {
    market: t`Market`,
    oi: t`Hyperliquid OI`,
    hl: t`Hyperliquid`,
    binance: t`Binance`,
    binanceArb: t`Binance-HL Arb`,
    bybit: t`Bybit`,
    bybitArb: t`Bybit-HL Arb`,
  };
}
