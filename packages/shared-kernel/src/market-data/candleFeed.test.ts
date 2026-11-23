import {
  ApiRequestError,
  HttpRequestError,
  type InfoClient,
  type SubscriptionClient,
} from "@nktkas/hyperliquid";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { HyperliquidTransport } from "../hl-acl/HyperliquidTransport";
import { createCandleFeed } from "./candleFeed";

function createHarness() {
  const candleSnapshot = vi.fn<InfoClient["candleSnapshot"]>();
  const callbacks = new Map<string, (raw: unknown) => void>();
  const unsubscribe = vi.fn((): Promise<void> => Promise.resolve());
  const candle = vi.fn(
    (request: { coin: string; interval: string }, callback: (raw: unknown) => void) => {
      callbacks.set(`${request.coin}:${request.interval}`, callback);
      return Promise.resolve({ unsubscribe });
    },
  );
  const deps = {
    infoClient: { candleSnapshot } as unknown as InfoClient,
    subscriptionClient: { candle } as unknown as SubscriptionClient,
    transport: new HyperliquidTransport(),
  };
  return { callbacks, candle, candleSnapshot, deps, unsubscribe };
}

describe("createCandleFeed 历史快照", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("网络瞬断和 5xx 后按退避恢复，返回原始 OHLCV 字符串", async () => {
    const { candleSnapshot, deps } = createHarness();
    const raw = [
      { t: 1, T: 2, s: "ETH", i: "1m" as const, o: "1", c: "2", h: "3", l: "1", v: "4", n: 5 },
    ];
    candleSnapshot
      .mockRejectedValueOnce(new HttpRequestError({ cause: new TypeError("Failed to fetch") }))
      .mockRejectedValueOnce(
        new HttpRequestError({ response: new Response(null, { status: 503 }) }),
      )
      .mockResolvedValue(raw);

    const result = createCandleFeed(deps).getCandleSnapshot({
      coin: "ETH",
      interval: "1m",
      startTime: 0,
      endTime: 2,
    });
    const settled = result.then(
      (candles) => candles,
      (error: unknown) => error,
    );
    await vi.advanceTimersByTimeAsync(999);
    expect(candleSnapshot).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(candleSnapshot).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1_999);
    expect(candleSnapshot).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(await settled).toEqual(raw);
    expect(candleSnapshot).toHaveBeenCalledTimes(3);
    expect(candleSnapshot).toHaveBeenLastCalledWith({
      coin: "ETH",
      interval: "1m",
      startTime: 0,
      endTime: 2,
    });
  });

  it("持续超时仅请求四次，1/2/4 秒后透传最终错误", async () => {
    const { candleSnapshot, deps } = createHarness();
    const error = new HttpRequestError({
      detail: "Request timed out after 10000 ms",
      cause: new DOMException("Signal timed out.", "TimeoutError"),
    });
    candleSnapshot.mockRejectedValue(error);
    const result = createCandleFeed(deps).getCandleSnapshot({
      coin: "ETH",
      interval: "1m",
      startTime: 0,
    });
    const rejected = expect(result).rejects.toBe(error);
    await vi.advanceTimersByTimeAsync(6_999);
    expect(candleSnapshot).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(1);
    await rejected;
    expect(candleSnapshot).toHaveBeenCalledTimes(4);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    ["4xx 参数错误", new HttpRequestError({ response: new Response(null, { status: 422 }) })],
    [
      "429 交给共享 transport",
      new HttpRequestError({ response: new Response(null, { status: 429 }) }),
    ],
    ["200 非 JSON", new HttpRequestError({ response: new Response("not json", { status: 200 }) })],
    [
      "200 坏 JSON",
      new HttpRequestError({
        response: new Response("{", { status: 200 }),
        detail: "Invalid JSON response body",
        cause: new SyntaxError("Invalid JSON"),
      }),
    ],
    ["HL 校验失败", new ApiRequestError("Invalid request")],
    [
      "主动取消（默认 reason）",
      new HttpRequestError({
        detail: "Request aborted",
        cause: new DOMException("Aborted", "AbortError"),
      }),
    ],
    [
      "主动取消（自定义 reason）",
      new HttpRequestError({ detail: "Request aborted", cause: new Error("User canceled") }),
    ],
  ])("%s 只请求一次并透传错误", async (_name, error) => {
    const { candleSnapshot, deps } = createHarness();
    candleSnapshot.mockRejectedValue(error);
    await expect(
      createCandleFeed(deps).getCandleSnapshot({ coin: "ETH", interval: "1m", startTime: 0 }),
    ).rejects.toBe(error);
    expect(candleSnapshot).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("成功后解码出错不重放已成功的请求", async () => {
    const { candleSnapshot, deps } = createHarness();
    const error = new TypeError("Malformed candle");
    candleSnapshot.mockResolvedValue([
      {
        get t(): number {
          throw error;
        },
        T: 2,
        s: "ETH",
        i: "1m",
        o: "1",
        c: "2",
        h: "3",
        l: "1",
        v: "4",
        n: 5,
      },
    ]);
    await expect(
      createCandleFeed(deps).getCandleSnapshot({ coin: "ETH", interval: "1m", startTime: 0 }),
    ).rejects.toBe(error);
    expect(candleSnapshot).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("无故障快照立即返回，不省略空数据或新增等待", async () => {
    const { candleSnapshot, deps } = createHarness();
    candleSnapshot.mockResolvedValue([]);
    await expect(
      createCandleFeed(deps).getCandleSnapshot({ coin: "ETH", interval: "1m", startTime: 0 }),
    ).resolves.toEqual([]);
    expect(candleSnapshot).toHaveBeenCalledExactlyOnceWith({
      coin: "ETH",
      interval: "1m",
      startTime: 0,
    });
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("createCandleFeed shared realtime contract", () => {
  it("fans out identical coin/interval across feed instances and closes after the final release", async () => {
    const { callbacks, candle, deps, unsubscribe } = createHarness();
    const firstFeed = createCandleFeed(deps);
    const secondFeed = createCandleFeed(deps);
    const first = vi.fn();
    const second = vi.fn();

    const releaseFirst = firstFeed.subscribeCandles("ETH", "1m", first);
    const releaseSecond = secondFeed.subscribeCandles("ETH", "1m", second);
    await Promise.resolve();
    expect(candle).toHaveBeenCalledTimes(1);

    callbacks.get("ETH:1m")?.({
      t: 1,
      T: 2,
      s: "ETH",
      i: "1m",
      o: "1",
      c: "2",
      h: "3",
      l: "1",
      v: "4",
      n: 5,
    });
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);

    releaseFirst();
    expect(unsubscribe).not.toHaveBeenCalled();
    releaseSecond();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it("uses interval in channel identity", async () => {
    const { candle, deps } = createHarness();
    const feed = createCandleFeed(deps);
    feed.subscribeCandles("ETH", "1m", vi.fn());
    feed.subscribeCandles("ETH", "5m", vi.fn());
    await Promise.resolve();
    expect(candle).toHaveBeenCalledTimes(2);
  });
});
