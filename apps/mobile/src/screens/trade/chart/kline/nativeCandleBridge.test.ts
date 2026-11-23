import { describe, expect, it, vi } from "vitest";

import {
  createCandleFeed,
  createInfoClient,
  HyperliquidTransport,
  NetworkConfig,
  type Candle,
  type CandleFeed,
  type CandleFeedDeps,
} from "@sigla/shared-kernel";

import { CANDLE_BRIDGE_TAG, parseCandleBridgeRequest } from "./candleBridgeProtocol";
import { NativeCandleBridge } from "./nativeCandleBridge";

const candle: Candle = {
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
};

function request(value: Record<string, unknown>): string {
  return JSON.stringify({ tag: CANDLE_BRIDGE_TAG, session: "session-a", ...value });
}

describe("NativeCandleBridge", () => {
  it.each([
    ["恢复", true, "snapshot", 3],
    ["耗尽", false, "snapshotError", 4],
  ] as const)(
    "共享 feed 重试%s后才向 WebView 投递最终结果",
    async (_name, recover, kind, attempts) => {
      vi.useFakeTimers();
      try {
        const error = new TypeError("Failed to fetch");
        const fetchMock = vi
          .fn<typeof fetch>()
          .mockRejectedValueOnce(error)
          .mockRejectedValueOnce(error)
          .mockImplementation(() =>
            recover
              ? Promise.resolve(
                  new Response(JSON.stringify([candle]), {
                    headers: { "Content-Type": "application/json" },
                  }),
                )
              : Promise.reject(error),
          );
        vi.stubGlobal("fetch", fetchMock);
        const network = new NetworkConfig(null);
        network.seedDefaultNetwork("testnet");
        const feed = createCandleFeed({
          infoClient: createInfoClient(network),
          subscriptionClient: {} as CandleFeedDeps["subscriptionClient"],
          transport: new HyperliquidTransport(),
        });
        const inject = vi.fn();
        const bridge = new NativeCandleBridge(feed);
        bridge.attach(inject);
        bridge.startSession("session-a");
        bridge.handleMessage(
          request({
            kind: "snapshot",
            requestId: "snapshot-1",
            request: { coin: "ETH", interval: "1m", startTime: recover ? 0 : 1 },
          }),
        );
        await vi.advanceTimersByTimeAsync(999);
        expect(inject).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(6_001);
        expect(fetchMock).toHaveBeenCalledTimes(attempts);
        expect(inject).toHaveBeenCalledTimes(1);
        expect(inject.mock.calls[0]?.[0]).toContain(`"kind":"${kind}"`);
        bridge.dispose();
      } finally {
        vi.useRealTimers();
        vi.unstubAllGlobals();
      }
    },
  );

  it("owns realtime subscriptions in RN and releases them on unsubscribe/session switch", () => {
    let push: ((next: Candle) => void) | undefined;
    const release = vi.fn();
    const feed = {
      getCandleSnapshot: vi.fn(),
      subscribeCandles: vi.fn((_coin, _interval, callback) => {
        push = callback;
        return release;
      }),
    } satisfies CandleFeed;
    const inject = vi.fn();
    const bridge = new NativeCandleBridge(feed);
    bridge.attach(inject);
    bridge.startSession("session-a");
    bridge.handleMessage(
      request({ kind: "subscribe", subscriptionId: "sub-1", coin: "ETH", interval: "1m" }),
    );

    push?.(candle);
    expect(inject.mock.calls.at(-1)?.[0]).toContain('"kind":"candle"');
    bridge.handleMessage(request({ kind: "unsubscribe", subscriptionId: "sub-1" }));
    expect(release).toHaveBeenCalledTimes(1);

    bridge.handleMessage(
      request({ kind: "subscribe", subscriptionId: "sub-2", coin: "ETH", interval: "1m" }),
    );
    bridge.startSession("session-b");
    expect(release).toHaveBeenCalledTimes(2);
  });

  it("HIP-3 candle subscription 保留 canonical dex:coin", () => {
    const feed = {
      getCandleSnapshot: vi.fn(),
      subscribeCandles: vi.fn(() => vi.fn()),
    } as unknown as CandleFeed;
    const bridge = new NativeCandleBridge(feed);
    bridge.attach(vi.fn());
    bridge.startSession("session-a");

    bridge.handleMessage(
      request({
        kind: "subscribe",
        subscriptionId: "sub-hip3",
        coin: "xyz:GOLD",
        interval: "15m",
      }),
    );

    expect(feed.subscribeCandles).toHaveBeenCalledWith("xyz:GOLD", "15m", expect.any(Function));
  });

  it("drops a snapshot response that resolves after its WebView session was replaced", async () => {
    let resolveSnapshot: ((candles: ReadonlyArray<Candle>) => void) | undefined;
    const feed = {
      getCandleSnapshot: vi.fn(
        () =>
          new Promise<ReadonlyArray<Candle>>((resolve) => {
            resolveSnapshot = resolve;
          }),
      ),
      subscribeCandles: vi.fn(),
    } as unknown as CandleFeed;
    const inject = vi.fn();
    const bridge = new NativeCandleBridge(feed);
    bridge.attach(inject);
    bridge.startSession("session-a");
    bridge.handleMessage(
      request({
        kind: "snapshot",
        requestId: "snapshot-1",
        request: { coin: "ETH", interval: "1m", startTime: 1 },
      }),
    );
    bridge.startSession("session-b");
    resolveSnapshot?.([candle]);
    await Promise.resolve();

    expect(inject).not.toHaveBeenCalled();
  });

  it("drops a realtime candle callback from a released WebView session", () => {
    let pushFromOldSession: ((next: Candle) => void) | undefined;
    const release = vi.fn();
    const feed = {
      getCandleSnapshot: vi.fn(),
      subscribeCandles: vi.fn((_coin, _interval, callback) => {
        pushFromOldSession = callback;
        return release;
      }),
    } satisfies CandleFeed;
    const inject = vi.fn();
    const bridge = new NativeCandleBridge(feed);
    bridge.attach(inject);
    bridge.startSession("session-a");
    bridge.handleMessage(
      request({ kind: "subscribe", subscriptionId: "sub-1", coin: "ETH", interval: "1m" }),
    );

    bridge.startSession("session-b");
    pushFromOldSession?.(candle);

    expect(release).toHaveBeenCalledTimes(1);
    expect(inject).not.toHaveBeenCalled();
  });

  it("ignores a late request message from a replaced WebView session", () => {
    const feed = {
      getCandleSnapshot: vi.fn(),
      subscribeCandles: vi.fn(),
    } as unknown as CandleFeed;
    const bridge = new NativeCandleBridge(feed);
    bridge.attach(vi.fn());
    bridge.startSession("session-a");
    bridge.startSession("session-b");

    bridge.handleMessage(
      request({
        kind: "snapshot",
        requestId: "late-snapshot",
        request: { coin: "ETH", interval: "1m", startTime: 1 },
      }),
    );

    expect(feed.getCandleSnapshot).not.toHaveBeenCalled();
    expect(feed.subscribeCandles).not.toHaveBeenCalled();
  });
});

describe("parseCandleBridgeRequest", () => {
  it("rejects malformed or unsupported interval messages", () => {
    expect(parseCandleBridgeRequest("not-json")).toBeUndefined();
    expect(
      parseCandleBridgeRequest(
        request({ kind: "subscribe", subscriptionId: "sub-1", coin: "ETH", interval: "7m" }),
      ),
    ).toBeUndefined();
  });
});
