import { TIMEFRAME_MS } from "../value-objects/timeframe";
import type { AssetCtxSample } from "./assetCtx";
import type { PredictedFundingVenue } from "./predictedFunding";

export type PredictedFundingSample = readonly [
  at: number,
  venues: readonly PredictedFundingVenue[],
];

export type MarketMinuteRow =
  | { readonly source: "assetCtx"; readonly sample: AssetCtxSample }
  | { readonly source: "predictedFunding"; readonly sample: PredictedFundingSample };

export type MarketMinuteSource = MarketMinuteRow["source"];

export const MARKET_MINUTE_BUFFER_MS = 2 * TIMEFRAME_MS["1h"];

export interface MarketObservationCoverage {
  readonly coin: string;
  readonly source: MarketMinuteSource;
  /** 最早封存的样本时间（UTC epoch 毫秒）；尚无归档时为 null。 */
  readonly startedAt: number | null;
}
