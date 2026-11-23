/**
 * 现货下单区费率档展示（`SpotScaleSummary` / `SpotTwapSummary` 共用）。
 *
 * 官方下单区印的是**费率档**（`0.0450% / 0.0150%` = taker / maker）而非本单金额，
 * 四位小数。缺档（未连钱包 / 旧 fixture 无 spot 费率）时印 `--`，不伪造 0%。
 */
import { formatRatioPercent, safeBNNullable, withThousands } from "@sigla/shared-kernel";
import type { SpotOrderConfirmationFeeRates } from "@sigla/spot";

const DASH = "--";

/** 0-1 ratio 费率串 → 百分比展示（四位小数，全程 BigNumber）。 */
export function formatSpotFeeRate(rate: string | undefined): string {
  const parsed = safeBNNullable(rate);
  return parsed === null ? DASH : `${withThousands(formatRatioPercent(parsed, 4))}%`;
}

/** taker / maker 两档拼成官方那一行（入参是票据发布的本单适用费率）。 */
export function formatSpotFeeRatePair(fees: SpotOrderConfirmationFeeRates): string {
  return `${formatSpotFeeRate(fees.takerRate)} / ${formatSpotFeeRate(fees.makerRate)}`;
}
