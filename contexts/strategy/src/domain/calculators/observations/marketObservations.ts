import BigNumber from "bignumber.js";

import type { MarketMinuteRow } from "../../archive/marketMinutes";
import type { PredictedFundingVenue } from "../../archive/predictedFunding";
import type { MarketObservationField } from "../../signal/candleObservation";

function hourlyRate(venues: readonly PredictedFundingVenue[], venue: string) {
  const value = venues.find(([name]) => name === venue)?.[1];
  // HL 的周期固定为每小时，外所的周期按快照记录，缺失时无法换算。
  const hours = venue === "HlPerp" ? 1 : value?.fundingIntervalHours;
  return value == null || hours === undefined
    ? undefined
    : BigNumber(value.fundingRate).dividedBy(hours);
}

export function marketObservationValue(
  field: MarketObservationField,
  row: MarketMinuteRow | undefined,
  previous: MarketMinuteRow | undefined,
): number {
  if (row?.source === "assetCtx") {
    const [, openInterest, mark, oracle, , volume] = row.sample;
    switch (field) {
      case "openInterest":
        return Number(openInterest);
      case "openInterestChange":
        return previous?.source === "assetCtx"
          ? BigNumber(openInterest).minus(previous.sample[1]).toNumber()
          : Number.NaN;
      case "markOracleBasis":
        return BigNumber(oracle).gt(0)
          ? BigNumber(mark).minus(oracle).dividedBy(oracle).toNumber()
          : Number.NaN;
      case "volume24h":
        return Number(volume);
    }
  }
  if (row?.source !== "predictedFunding") return Number.NaN;
  const [, venues] = row.sample;
  switch (field) {
    case "predictedFundingRate":
      return hourlyRate(venues, "HlPerp")?.toNumber() ?? Number.NaN;
    case "binancePredictedFundingRate":
      return hourlyRate(venues, "BinPerp")?.toNumber() ?? Number.NaN;
    case "bybitPredictedFundingRate":
      return hourlyRate(venues, "BybitPerp")?.toNumber() ?? Number.NaN;
    case "binanceFundingSpread":
    case "bybitFundingSpread": {
      const hl = hourlyRate(venues, "HlPerp");
      const venue = field === "binanceFundingSpread" ? "BinPerp" : "BybitPerp";
      return hl === undefined
        ? Number.NaN
        : (hourlyRate(venues, venue)?.minus(hl).toNumber() ?? Number.NaN);
    }
    default:
      return Number.NaN;
  }
}
