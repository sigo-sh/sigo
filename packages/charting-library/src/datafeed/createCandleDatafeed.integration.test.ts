import type {
  Bar,
  LibrarySymbolInfo,
  PeriodParams,
  ResolutionString,
} from "@sigla/charting-library";
import type {
  Candle,
  CandleFeed,
  CandleInterval,
  CandleSnapshotRequest,
} from "@sigla/shared-kernel";

import { createCandleDatafeed } from "./createCandleDatafeed";

const ONE_HOUR: Candle = {
  t: 1_785_024_000_000,
  T: 1_785_027_599_999,
  s: "BTC",
  i: "1h",
  o: "64397.0",
  c: "64549.0",
  h: "64750.0",
  l: "64367.0",
  v: "1.23451",
  n: 399,
};

const FIFTEEN_MINUTES: Candle = {
  ...ONE_HOUR,
  T: 1_785_024_899_999,
  i: "15m",
  c: "64448.0",
  h: "64489.0",
  l: "64379.0",
  v: "0.18306",
  n: 73,
};

class FakeCandleFeed implements CandleFeed {
  readonly requests: CandleSnapshotRequest[] = [];
  readonly subscriptions: Array<{
    readonly coin: string;
    readonly interval: CandleInterval;
    readonly callback: (candle: Candle) => void;
    active: boolean;
  }> = [];

  async getCandleSnapshot(req: CandleSnapshotRequest): Promise<ReadonlyArray<Candle>> {
    this.requests.push(req);
    return req.interval === "15m" ? [FIFTEEN_MINUTES] : [ONE_HOUR];
  }

  subscribeCandles(
    coin: string,
    interval: CandleInterval,
    callback: (candle: Candle) => void,
  ): () => void {
    const subscription = { coin, interval, callback, active: true };
    this.subscriptions.push(subscription);
    return () => {
      subscription.active = false;
    };
  }

  emit(candle: Candle): void {
    for (const subscription of this.subscriptions) {
      if (subscription.active && subscription.interval === candle.i) {
        subscription.callback(candle);
      }
    }
  }
}

function resolveSymbol(
  datafeed: ReturnType<typeof createCandleDatafeed>,
): Promise<LibrarySymbolInfo> {
  return new Promise((resolve, reject) => {
    datafeed.resolveSymbol("perp:BTC", resolve, reject);
  });
}

function getBars(
  datafeed: ReturnType<typeof createCandleDatafeed>,
  symbol: LibrarySymbolInfo,
  resolution: ResolutionString,
  period: PeriodParams,
): Promise<readonly Bar[]> {
  return new Promise((resolve, reject) => {
    datafeed.getBars(symbol, resolution, period, (bars) => resolve(bars), reject);
  });
}

describe("createCandleDatafeed integration", () => {
  it("映射冻结 OHLCV，并在 1h → 15m 切换时退订旧周期、隔离旧帧", async () => {
    const feed = new FakeCandleFeed();
    const datafeed = createCandleDatafeed({
      symbolResolver: () => ({ symbol: "BTC", displayName: "BTC", priceDecimals: 0, feed }),
    });
    const symbol = await resolveSymbol(datafeed);
    const period: PeriodParams = {
      from: ONE_HOUR.t / 1_000,
      to: ONE_HOUR.T / 1_000,
      countBack: 1,
      firstDataRequest: true,
    };

    const oneHourBars = await getBars(datafeed, symbol, "60" as ResolutionString, period);
    expect(feed.requests[0]?.interval).toBe("1h");
    expect(oneHourBars).toEqual([
      {
        time: ONE_HOUR.t,
        open: 64397,
        close: 64549,
        high: 64750,
        low: 64367,
        volume: 1.23451,
      },
    ]);

    const oneHourTicks: Bar[] = [];
    const fifteenMinuteTicks: Bar[] = [];
    datafeed.subscribeBars(
      symbol,
      "60" as ResolutionString,
      (bar) => oneHourTicks.push(bar),
      "one-hour",
      () => undefined,
    );
    feed.emit(ONE_HOUR);
    datafeed.unsubscribeBars("one-hour");
    datafeed.subscribeBars(
      symbol,
      "15" as ResolutionString,
      (bar) => fifteenMinuteTicks.push(bar),
      "fifteen-minutes",
      () => undefined,
    );
    feed.emit({ ...ONE_HOUR, c: "65000.0" });
    feed.emit(FIFTEEN_MINUTES);

    expect(feed.subscriptions.map(({ coin, interval }) => ({ coin, interval }))).toEqual([
      { coin: "BTC", interval: "1h" },
      { coin: "BTC", interval: "15m" },
    ]);
    expect(oneHourTicks).toHaveLength(1);
    expect(oneHourTicks[0]?.close).toBe(64549);
    expect(fifteenMinuteTicks).toEqual([
      {
        time: FIFTEEN_MINUTES.t,
        open: 64397,
        close: 64448,
        high: 64489,
        low: 64379,
        volume: 0.18306,
      },
    ]);
  });
});
