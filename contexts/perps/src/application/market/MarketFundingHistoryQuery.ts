import { createAbortError } from "@sigla/shared-kernel";

import {
  aggregateMarketFundingHistory,
  MARKET_FUNDING_RANGE_PRESETS,
  type AggregatedMarketFundingRate,
  type MarketFundingRange,
  type MarketFundingRate,
} from "../../domain/entities/MarketFundingHistory";

interface MarketFundingHistoryReader {
  getMarketFundingHistory(
    coin: string,
    startTime: number,
    endTime: number,
    signal?: AbortSignal,
  ): Promise<ReadonlyArray<MarketFundingRate>>;
}

type Clock = () => number;

/** 统一收编市场 Funding 的窗口选择、读取、聚合与累计口径。 */
export class MarketFundingHistoryQuery {
  private readonly reader: MarketFundingHistoryReader;
  private readonly clock: Clock;

  constructor(reader: MarketFundingHistoryReader, clock: Clock = Date.now) {
    this.reader = reader;
    this.clock = clock;
  }

  async load(
    coin: string,
    range: MarketFundingRange,
    signal?: AbortSignal,
  ): Promise<ReadonlyArray<AggregatedMarketFundingRate>> {
    if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : createAbortError();
    const endTime = this.clock();
    const startTime = endTime - MARKET_FUNDING_RANGE_PRESETS[range].lookbackMs;
    const source = await this.reader.getMarketFundingHistory(coin, startTime, endTime, signal);
    if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : createAbortError();

    return aggregateMarketFundingHistory(
      source.filter((row) => row.time >= startTime && row.time <= endTime),
      range,
    );
  }
}
