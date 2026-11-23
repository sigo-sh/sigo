export type PredictedFundingVenue = readonly [
  venue: string,
  value: {
    readonly fundingRate: string;
    readonly nextFundingTime: number;
    readonly fundingIntervalHours?: number | undefined;
  } | null,
];

export type PredictedFundingMarket = readonly [
  coin: string,
  venues: readonly PredictedFundingVenue[],
];

export const PREDICTED_FUNDING_FAILURE_THRESHOLD = 3;
