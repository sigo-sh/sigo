import { beforeEach, describe, expect, it } from "vitest";

import { TIMEFRAME_MS } from "../../domain/value-objects/timeframe";
import {
  HlCandleStream,
  type CandleChannelHandlers,
  type CandleChannels,
  type StreamProblem,
} from "./hlCandleStream";

// 15m 行情流（SIGLA-2268）：建在共享 realtime 上（ADR-0008，单连接 + refcount，保活与重订归 SDK）。这里只管各币订阅、解码、
// 「从何时起连着」。推送形态照 2026-11-12 mainnet 实测：SDK 的 `candle` 事件是单根对象。

const M15 = TIMEFRAME_MS["15m"];
const T0 = Date.UTC(2026, 10, 12, 0, 0);

class FakeChannels implements CandleChannels {
  readonly subscribed = new Map<string, CandleChannelHandlers>();
  readonly released: string[] = [];
  private listeners: (() => void)[] = [];
  isOnline = true;

  subscribe(coin: string, handlers: CandleChannelHandlers): () => void {
    this.subscribed.set(coin, handlers);
    return () => {
      this.subscribed.delete(coin);
      this.released.push(coin);
    };
  }

  online(): boolean {
    return this.isOnline;
  }

  onConnectionChange(listener: () => void): () => void {
    this.listeners.push(listener);
    return () => {
      this.listeners = this.listeners.filter((item) => item !== listener);
    };
  }

  setOnline(online: boolean): void {
    this.isOnline = online;
    for (const listener of this.listeners) listener();
  }

  candle(coin: string, t: number, close: string, interval = "15m"): void {
    this.subscribed.get(coin)?.push({
      t,
      T: t + M15 - 1,
      s: coin,
      i: interval,
      o: "1.0",
      c: close,
      h: "2.0",
      l: "0.5",
      v: "10.0",
      n: 3,
    });
  }
}

let clock: number;
let channels: FakeChannels;
let problems: StreamProblem[];
let stream: HlCandleStream;

beforeEach(() => {
  clock = T0;
  channels = new FakeChannels();
  problems = [];
  stream = new HlCandleStream(
    channels,
    () => clock,
    (problem) => problems.push(problem),
  );
});

describe("HlCandleStream", () => {
  it("逐币订阅；HL 确认之后这个币才算连着（取确认时刻与连接上线时刻中较晚的）", () => {
    stream.setCoins(["BTC", "ETH"]);
    expect([...channels.subscribed.keys()]).toEqual(["BTC", "ETH"]);
    expect(stream.bars("BTC")?.liveSince).toBeNull();

    clock = T0 + 2_000;
    channels.subscribed.get("BTC")!.confirmed();
    expect(stream.bars("BTC")?.liveSince).toBe(T0 + 2_000);
    expect(stream.bars("ETH")?.liveSince).toBeNull();
    expect(stream.bars("SOL")).toBeNull();
  });

  it("每根记最后一次推送；别的周期不收", () => {
    stream.setCoins(["BTC"]);
    channels.candle("BTC", T0, "100.1");
    channels.candle("BTC", T0, "100.4");
    channels.candle("BTC", T0 + M15, "100.6");
    channels.candle("BTC", T0, "999", "1m");

    const bars = stream.bars("BTC")!.bars;
    expect(bars.get(T0)).toEqual({
      time: T0,
      open: "1.0",
      high: "2.0",
      low: "0.5",
      close: "100.4",
      volume: "10.0",
      n: 3,
    });
    expect(bars.get(T0 + M15)?.close).toBe("100.6");
    expect(bars.size).toBe(2);
  });

  it("连接断开：所有币都不算连着，记下断开起点；重新上线后从上线时刻算（SDK 自己重订）", () => {
    stream.setCoins(["BTC"]);
    channels.subscribed.get("BTC")!.confirmed();
    expect(stream.status()).toEqual({ onlineSince: T0, downSince: null, lastOutage: null });

    clock = T0 + 60_000;
    channels.setOnline(false);
    expect(stream.bars("BTC")?.liveSince).toBeNull();
    expect(stream.status()).toEqual({
      onlineSince: null,
      downSince: T0 + 60_000,
      lastOutage: null,
    });

    clock = T0 + 20 * 60_000;
    channels.setOnline(true);
    expect(stream.bars("BTC")?.liveSince).toBe(T0 + 20 * 60_000);
    expect(stream.status()).toEqual({
      onlineSince: T0 + 20 * 60_000,
      downSince: null,
      lastOutage: { from: T0 + 60_000, to: T0 + 20 * 60_000 },
    });
  });

  it("SDK 丢了这个币已确认的订阅：这个币不算连着，报一条；共享 transport 重开成功再确认", () => {
    stream.setCoins(["BTC"]);
    const btc = channels.subscribed.get("BTC")!;
    btc.confirmed();

    btc.lost(new Error("resubscribe rejected"));
    expect(stream.bars("BTC")?.liveSince).toBeNull();
    expect(problems).toEqual([{ kind: "subscription_lost", coin: "BTC" }]);

    clock = T0 + 5_000;
    btc.confirmed();
    expect(stream.bars("BTC")?.liveSince).toBe(T0 + 5_000);
  });

  it("推送解码不了（HL 改了格式）：这个币不再从流里取（改走 REST），只报一次", () => {
    stream.setCoins(["BTC"]);
    const btc = channels.subscribed.get("BTC")!;
    btc.confirmed();

    btc.push({ t: "not-a-number" });
    btc.push({ t: "not-a-number" });

    expect(stream.bars("BTC")?.liveSince).toBeNull();
    expect(problems).toEqual([{ kind: "decode_failed", coin: "BTC" }]);
  });

  it("币表变了：新币订阅、下架的退订并丢掉它的推送", () => {
    stream.setCoins(["BTC", "OLD"]);
    channels.candle("OLD", T0, "3.0");

    stream.setCoins(["BTC", "NEW"]);

    expect([...channels.subscribed.keys()]).toEqual(["BTC", "NEW"]);
    expect(channels.released).toEqual(["OLD"]);
    expect(stream.bars("OLD")).toBeNull();
  });

  it("只留最近一天的推送：更早的剪掉，连着的起点也不早于剪枝边界（免得把剪掉的根当成没成交补出来）", () => {
    stream.setCoins(["BTC"]);
    channels.subscribed.get("BTC")!.confirmed();
    channels.candle("BTC", T0, "100.0");

    clock = T0 + 2 * TIMEFRAME_MS["1d"];
    channels.candle("BTC", clock - M15, "101.0");
    stream.setCoins(["BTC"]);

    const btc = stream.bars("BTC")!;
    expect(btc.bars.has(T0)).toBe(false);
    expect(btc.liveSince).toBe(clock - TIMEFRAME_MS["1d"]);
  });

  it("建流时连接还没上线：从建流起算断开", () => {
    const offline = new FakeChannels();
    offline.isOnline = false;
    const late = new HlCandleStream(
      offline,
      () => clock,
      () => undefined,
    );
    expect(late.status()).toEqual({ onlineSince: null, downSince: T0, lastOutage: null });
  });
});
