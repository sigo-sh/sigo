import { afterEach, describe, expect, it, vi } from "vitest";

import type {
  Bar,
  LibrarySymbolInfo,
  Mark,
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
import type { CandleChartSymbol } from "./types";

const SUPPORTED_RESOLUTIONS = [
  "1",
  "3",
  "5",
  "15",
  "30",
  "60",
  "120",
  "240",
  "480",
  "720",
  "1D",
  "3D",
  "1W",
  "1M",
] as const;

const ADDED_RESOLUTIONS = [
  ["3", "3m"],
  ["120", "2h"],
  ["480", "8h"],
  ["720", "12h"],
  ["3D", "3d"],
] as const;

function candle(coin: string, interval: CandleInterval): Candle {
  return {
    t: 1_785_024_000_000,
    T: 1_785_027_599_999,
    s: coin,
    i: interval,
    o: "1",
    c: "2",
    h: "3",
    l: "0.5",
    v: "10",
    n: 1,
  };
}

class SpyFeed implements CandleFeed {
  readonly requests: CandleSnapshotRequest[] = [];
  readonly subscriptions: Array<{ coin: string; interval: CandleInterval }> = [];
  listeners: ReadonlyArray<{
    interval: CandleInterval;
    callback: (nextCandle: Candle) => void;
  }> = [];

  async getCandleSnapshot(req: CandleSnapshotRequest): Promise<ReadonlyArray<Candle>> {
    this.requests.push(req);
    return [candle(req.coin, req.interval)];
  }

  subscribeCandles(
    coin: string,
    interval: CandleInterval,
    callback: (nextCandle: Candle) => void,
  ): () => void {
    this.subscriptions.push({ coin, interval });
    this.listeners = [...this.listeners, { interval, callback }];
    return () => undefined;
  }

  emit(nextCandle: Candle): void {
    this.listeners.forEach(({ interval, callback }) => {
      if (interval === nextCandle.i) callback(nextCandle);
    });
  }
}

const PERIOD: PeriodParams = {
  from: 1_785_024_000,
  to: 1_785_027_599,
  countBack: 1,
  firstDataRequest: true,
};

function resolve(
  datafeed: ReturnType<typeof createCandleDatafeed>,
  ticker: string,
): Promise<LibrarySymbolInfo> {
  return new Promise((res, rej) => {
    datafeed.resolveSymbol(ticker, res, rej);
  });
}

function ready(
  datafeed: ReturnType<typeof createCandleDatafeed>,
): Promise<readonly ResolutionString[]> {
  return new Promise((resolve) => {
    datafeed.onReady((config) => resolve(config.supported_resolutions ?? []));
  });
}

const PERP_TICKER = "perp:BTC";
const SPOT_TICKER = "spot:@107";

/** 两个来源各一个符号的 universe：断言取数 / 订阅确实按 ticker 分流。 */
function twoSourceUniverse(): {
  readonly perpFeed: SpyFeed;
  readonly spotFeed: SpyFeed;
  readonly datafeed: ReturnType<typeof createCandleDatafeed>;
} {
  const perpFeed = new SpyFeed();
  const spotFeed = new SpyFeed();
  const specs: Record<string, CandleChartSymbol> = {
    [PERP_TICKER]: { symbol: "BTC", displayName: "BTC-USDC", priceDecimals: 1, feed: perpFeed },
    [SPOT_TICKER]: { symbol: "@107", displayName: "HYPE/USDC", priceDecimals: 4, feed: spotFeed },
  };
  return {
    perpFeed,
    spotFeed,
    datafeed: createCandleDatafeed({ symbolResolver: (ticker) => specs[ticker] ?? null }),
  };
}

describe("createCandleDatafeed 多符号解析", () => {
  const originalTimezone = process.env["TZ"];

  afterEach(() => {
    if (originalTimezone === undefined) delete process.env["TZ"];
    else process.env["TZ"] = originalTimezone;
  });

  it.each(["perp", "spot", "outcome"] as const)(
    "%s 展示元数据随 symbolInfo 透传，ticker 不参与类型推断",
    async (marketKind) => {
      const datafeed = createCandleDatafeed({
        symbolResolver: () => ({
          symbol: "opaque",
          displayName: "展示名",
          priceDecimals: 2,
          marketKind,
          feed: new SpyFeed(),
        }),
      });
      expect(await resolve(datafeed, "unrelated-key")).toMatchObject({
        name: "展示名",
        ticker: "unrelated-key",
        type: "crypto",
        pricescale: 100,
        marketKind,
      });
    },
  );

  it("native 未选择逐值展示时不增加市场元数据", async () => {
    const { datafeed } = twoSourceUniverse();
    expect(await resolve(datafeed, PERP_TICKER)).not.toHaveProperty("marketKind");
  });

  it("全局配置和 symbol info 发布相同的 14 档 resolution", async () => {
    const { datafeed } = twoSourceUniverse();

    const resolutions = await ready(datafeed);
    const symbol = await resolve(datafeed, PERP_TICKER);

    expect(resolutions).toEqual(SUPPORTED_RESOLUTIONS);
    expect(symbol.supported_resolutions).toEqual(SUPPORTED_RESOLUTIONS);
  });

  it("按传入的 symbolName 走 resolver，而非构造期绑定值", async () => {
    const { datafeed } = twoSourceUniverse();

    const perp = await resolve(datafeed, PERP_TICKER);
    expect(perp.ticker).toBe(PERP_TICKER);
    expect(perp.name).toBe("BTC-USDC");
    expect(perp.pricescale).toBe(10);

    const spot = await resolve(datafeed, SPOT_TICKER);
    expect(spot.ticker).toBe(SPOT_TICKER);
    expect(spot.name).toBe("HYPE/USDC");
    expect(spot.pricescale).toBe(10_000);
  });

  it("symbol metadata 使用浏览器本地时区", async () => {
    process.env["TZ"] = "Asia/Shanghai";
    const { datafeed } = twoSourceUniverse();

    const perp = await resolve(datafeed, PERP_TICKER);

    expect(perp.timezone).toBe("Asia/Shanghai");
  });

  it("浏览器时区不受 TradingView 支持时安全回退 UTC", async () => {
    process.env["TZ"] = "Antarctica/Troll";
    const { datafeed } = twoSourceUniverse();

    const perp = await resolve(datafeed, PERP_TICKER);

    expect(perp.timezone).toBe("Etc/UTC");
  });

  it("Volume 使用两位基础精度交给 vendor 做 compact 自适应格式化", async () => {
    const { datafeed } = twoSourceUniverse();

    const symbol = await resolve(datafeed, PERP_TICKER);

    expect(symbol.volume_precision).toBe(2);
  });

  it("resolver 认不出的 ticker 走 onError", async () => {
    const datafeed = createCandleDatafeed({ symbolResolver: () => null });
    await expect(resolve(datafeed, "perp:NOPE")).rejects.toBeTruthy();
  });

  it("marks provider 只接收可见时间窗，并原样返回壳已映射的 vendor marks", async () => {
    const marksProvider = vi.fn(async () => [
      {
        id: "fill:1",
        time: 15,
        color: { border: "#fff", background: "#000" },
        text: "Buy",
        label: "B",
        labelFontColor: "#fff",
        minSize: 14,
      },
    ]);
    const { perpFeed } = twoSourceUniverse();
    const datafeed = createCandleDatafeed({
      symbolResolver: () => ({
        symbol: "BTC",
        displayName: "BTC-USDC",
        priceDecimals: 1,
        feed: perpFeed,
      }),
      marksProvider,
    });
    const symbol = await resolve(datafeed, PERP_TICKER);
    let received: unknown;

    datafeed.getMarks?.(
      symbol,
      10,
      20,
      (marks) => {
        received = marks;
      },
      "60" as ResolutionString,
    );

    await vi.waitFor(() => expect(received).toBeDefined());
    expect(marksProvider).toHaveBeenCalledWith(PERP_TICKER, 10, 20, "60");
    expect(received).toEqual([expect.objectContaining({ id: "fill:1", time: 15, label: "B" })]);
  });

  it("并发合法窗口反序返回各自 marks；provider失败与vendor callback异常都只回调一次", async () => {
    const { perpFeed } = twoSourceUniverse();
    const markOne: Mark = {
      id: "first-window",
      time: 1,
      color: "green",
      text: "first",
      label: "B",
      labelFontColor: "white",
      minSize: 14,
    };
    const markTwo: Mark = { ...markOne, id: "second-window", time: 3, text: "second" };
    let finish: (marks: Mark[]) => void = () => undefined;
    const provider = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      )
      .mockResolvedValueOnce([markTwo])
      .mockRejectedValueOnce(new Error("offline"));
    const datafeed = createCandleDatafeed({
      symbolResolver: () => ({
        symbol: "ETH",
        displayName: "ETH",
        priceDecimals: 1,
        feed: perpFeed,
      }),
      marksProvider: provider,
    });
    const symbol = await resolve(datafeed, PERP_TICKER);
    const first = vi.fn();
    const second = vi.fn();
    datafeed.getMarks?.(symbol, 1, 2, first, "15" as ResolutionString);
    datafeed.getMarks?.(symbol, 3, 4, second, "15" as ResolutionString);
    await vi.waitFor(() => expect(second).toHaveBeenCalledExactlyOnceWith([markTwo]));
    finish([markOne]);
    await vi.waitFor(() => expect(first).toHaveBeenCalledExactlyOnceWith([markOne]));
    const failure = vi.fn();
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    datafeed.getMarks?.(symbol, 5, 6, failure, "15" as ResolutionString);
    await vi.waitFor(() => expect(failure).toHaveBeenCalledExactlyOnceWith([]));
    const throwing = vi.fn(() => {
      throw new Error("vendor callback");
    });
    provider.mockResolvedValue([]);
    datafeed.getMarks?.(symbol, 5, 6, throwing, "15" as ResolutionString);
    await vi.waitFor(() => expect(throwing).toHaveBeenCalledOnce());
    expect(log).toHaveBeenCalledWith(
      "[tradingview] getMarks callback failed",
      expect.objectContaining({
        ticker: PERP_TICKER,
        from: 5,
        to: 6,
        resolution: "15",
        error: expect.any(Error),
      }),
    );
    log.mockRestore();
  });

  it("getBars 按 symbolInfo.ticker 路由到该符号的 feed 与 symbol", async () => {
    const { perpFeed, spotFeed, datafeed } = twoSourceUniverse();

    const spot = await resolve(datafeed, SPOT_TICKER);
    await new Promise<void>((res, rej) => {
      datafeed.getBars(spot, "60" as ResolutionString, PERIOD, () => res(), rej);
    });

    expect(spotFeed.requests).toEqual([expect.objectContaining({ coin: "@107", interval: "1h" })]);
    expect(perpFeed.requests).toEqual([]);
  });

  it("getBars 首屏补尾部平线，左翻历史分页原样返回", async () => {
    const { perpFeed } = twoSourceUniverse();
    const onTrailingBar = vi.fn();
    const datafeed = createCandleDatafeed({
      symbolResolver: () => ({
        symbol: "BTC",
        displayName: "BTC",
        priceDecimals: 1,
        feed: perpFeed,
      }),
      onTrailingBar,
    });
    const symbol = await resolve(datafeed, PERP_TICKER);
    const readBars = (firstDataRequest: boolean): Promise<Bar[]> =>
      new Promise((res, rej) => {
        datafeed.getBars(
          symbol,
          "60" as ResolutionString,
          { ...PERIOD, to: 1_785_038_400, firstDataRequest },
          res,
          rej,
        );
      });

    const pageBars = await readBars(false);
    expect(pageBars).toEqual([
      { time: 1_785_024_000_000, open: 1, high: 3, low: 0.5, close: 2, volume: 10 },
    ]);
    expect(onTrailingBar).not.toHaveBeenCalled();
    expect(await readBars(true)).toEqual([
      ...pageBars,
      { time: 1_785_034_800_000, open: 2, high: 2, low: 2, close: 2, volume: 0 },
    ]);
    expect(onTrailingBar).toHaveBeenCalledExactlyOnceWith(1_785_034_800_000, "1h");
  });

  it("getBars 空首屏保持 noData，历史失败仍走 onError", async () => {
    const { perpFeed, datafeed } = twoSourceUniverse();
    const symbol = await resolve(datafeed, PERP_TICKER);
    const snapshot = vi.spyOn(perpFeed, "getCandleSnapshot").mockResolvedValue([]);
    const result = vi.fn();
    const error = vi.fn();
    datafeed.getBars(symbol, "60" as ResolutionString, PERIOD, result, error);
    await vi.waitFor(() => expect(result).toHaveBeenCalledExactlyOnceWith([], { noData: true }));

    snapshot.mockRejectedValue(new Error("offline"));
    datafeed.getBars(symbol, "60" as ResolutionString, PERIOD, result, error);
    await vi.waitFor(() => expect(error).toHaveBeenCalledExactlyOnceWith("offline"));
    expect(result).toHaveBeenCalledOnce();
  });

  it("subscribeBars 按 symbolInfo.ticker 路由到该符号的 feed 与 symbol", async () => {
    const { perpFeed, spotFeed, datafeed } = twoSourceUniverse();

    const perp = await resolve(datafeed, PERP_TICKER);
    const spot = await resolve(datafeed, SPOT_TICKER);
    datafeed.subscribeBars(
      perp,
      "15" as ResolutionString,
      () => undefined,
      "a",
      () => undefined,
    );
    datafeed.subscribeBars(
      spot,
      "60" as ResolutionString,
      () => undefined,
      "b",
      () => undefined,
    );

    expect(perpFeed.subscriptions).toEqual([{ coin: "BTC", interval: "15m" }]);
    expect(spotFeed.subscriptions).toEqual([{ coin: "@107", interval: "1h" }]);
  });

  it.each(ADDED_RESOLUTIONS)(
    "新增 %s resolution 的历史请求使用 %s interval",
    async (resolution, interval) => {
      const { perpFeed, datafeed } = twoSourceUniverse();
      const symbol = await resolve(datafeed, PERP_TICKER);

      await new Promise<void>((res, rej) => {
        datafeed.getBars(symbol, resolution as ResolutionString, PERIOD, () => res(), rej);
      });

      expect(perpFeed.requests).toEqual([expect.objectContaining({ coin: "BTC", interval })]);
    },
  );

  it.each(ADDED_RESOLUTIONS)(
    "新增 %s resolution 的实时订阅使用 %s interval",
    async (resolution, interval) => {
      const { perpFeed, datafeed } = twoSourceUniverse();
      const symbol = await resolve(datafeed, PERP_TICKER);
      let ticks: readonly number[] = [];

      datafeed.subscribeBars(
        symbol,
        resolution as ResolutionString,
        (bar) => {
          ticks = [...ticks, bar.close];
        },
        resolution,
        () => undefined,
      );
      perpFeed.emit(candle("BTC", interval));
      perpFeed.emit({ ...candle("BTC", interval), c: "4" });

      expect(perpFeed.subscriptions).toEqual([{ coin: "BTC", interval }]);
      expect(ticks).toEqual([2, 4]);
    },
  );
});
