import { describe, expect, it } from "vitest";

import type { ArchiveCandle } from "../value-objects/marketData";
import { TIMEFRAME_MS } from "../value-objects/timeframe";
import {
  closedBarsFromStream,
  streamCovers,
  streamSteady,
  type StreamedBars,
} from "./streamCandles";

// 15m 改由行情流采集（SIGLA-2268）：订阅确认早于该根开盘、之后一直连着，最后一次推送就是收盘值；没成交的根 HL 不推，按
//「前收平推、量 0.0」补（与 REST 逐字节一致，2026-11-12 mainnet 实测 569/569）。覆盖不了就回 null，由调用方改走 REST。

const M15 = TIMEFRAME_MS["15m"];
const T0 = Date.UTC(2026, 10, 12, 0, 0);
const cursor = { first: T0 - 10 * M15, last: T0 - M15, continuousSince: T0 - 10 * M15 };

function bar(time: number, close: string, volume = "12.5"): ArchiveCandle {
  return { time, open: "100.0", high: "101.0", low: "99.0", close, volume };
}

function stream(liveSince: number | null, bars: readonly ArchiveCandle[]): StreamedBars {
  return { liveSince, bars: new Map(bars.map((candle) => [candle.time, candle])) };
}

describe("closedBarsFromStream：从行情流取游标之后已收盘的 15m", () => {
  it("订阅早于这根开盘、一直连着：收盘过 5 秒后给出最后一次推送", () => {
    const pushed = bar(T0, "100.5");
    expect(
      closedBarsFromStream({
        cursor,
        interval: "15m",
        stream: stream(T0 - 60_000, [pushed]),
        lastClose: "99.8",
        now: T0 + M15 + 5_000,
      }),
    ).toEqual([pushed]);
  });

  it("收盘还不到 5 秒、或还没收盘：这根不给（空列表，不回退 REST）", () => {
    const input = {
      cursor,
      interval: "15m" as const,
      stream: stream(T0 - 60_000, [bar(T0, "100.5")]),
      lastClose: "99.8",
    };
    expect(closedBarsFromStream({ ...input, now: T0 + M15 + 4_999 })).toEqual([]);
    expect(closedBarsFromStream({ ...input, now: T0 + 60_000 })).toEqual([]);
  });

  it("没成交的根：HL 不推，后面有了推送才按前收平推、量 0.0 补（同 REST：下一笔成交时才生成）；连着几根空的沿用同一个前收", () => {
    const traded = bar(T0 + M15, "100.7");
    // 正在走的那根有了推送：前面收盘的空根都已生成
    const current = bar(T0 + 3 * M15, "100.9");
    expect(
      closedBarsFromStream({
        cursor,
        interval: "15m",
        stream: stream(T0 - 60_000, [traded, current]),
        lastClose: "99.8",
        now: T0 + 3 * M15 + 5_000,
      }),
    ).toEqual([
      { time: T0, open: "99.8", high: "99.8", low: "99.8", close: "99.8", volume: "0.0", n: 0 },
      traded,
      {
        time: T0 + 2 * M15,
        open: "100.7",
        high: "100.7",
        low: "100.7",
        close: "100.7",
        volume: "0.0",
        n: 0,
      },
    ]);
  });

  it("尾部没成交的根：后面还没有推送就先不补（REST 这时也还没有这根，游标停住，对账不会误报）", () => {
    const traded = bar(T0, "100.7");
    expect(
      closedBarsFromStream({
        cursor,
        interval: "15m",
        stream: stream(T0 - 60_000, [traded]),
        lastClose: "99.8",
        now: T0 + 3 * M15 + 5_000,
      }),
    ).toEqual([traded]);
  });

  it("停住超过 2 根（后面一直没推送）：回 null，改用 REST 核对一次（防订阅静默坏掉）", () => {
    expect(
      closedBarsFromStream({
        cursor,
        interval: "15m",
        stream: stream(T0 - 60_000, [bar(T0, "100.7")]),
        lastClose: "99.8",
        now: T0 + 4 * M15 + 5_000,
      }),
    ).toBeNull();
  });

  it("订阅晚于要取的第一根开盘（刚连上 / 断线重连）：回 null，这一轮改走 REST", () => {
    expect(
      closedBarsFromStream({
        cursor,
        interval: "15m",
        stream: stream(T0 + 1, [bar(T0, "100.5")]),
        lastClose: "99.8",
        now: T0 + M15 + 5_000,
      }),
    ).toBeNull();
  });

  it("流没连着、没订阅这个币、没有游标或读不到前收：回 null", () => {
    const now = T0 + M15 + 5_000;
    const base = { cursor, interval: "15m" as const, lastClose: "99.8", now };
    expect(closedBarsFromStream({ ...base, stream: stream(null, []) })).toBeNull();
    expect(closedBarsFromStream({ ...base, stream: null })).toBeNull();
    expect(
      closedBarsFromStream({ ...base, cursor: null, stream: stream(T0 - 60_000, []) }),
    ).toBeNull();
    expect(
      closedBarsFromStream({ ...base, lastClose: null, stream: stream(T0 - 60_000, []) }),
    ).toBeNull();
  });
});

describe("streamSteady：流稳定 = 上一根整根都在流里（之后才把 15m 采集的 REST 份额让出来）", () => {
  it("订阅早于上一根开盘：稳定；晚于上一根开盘（刚重连）或没连着：不稳定，回退 REST 用满份额", () => {
    const now = T0 + M15 + 30_000;
    expect(streamSteady(T0, now)).toBe(true);
    expect(streamSteady(T0 + 1, now)).toBe(false);
    expect(streamSteady(null, now)).toBe(false);
  });
});

describe("streamCovers：订阅确认早于游标之后那根的开盘", () => {
  it("早于或等于：覆盖；晚于、没连着、没有游标：不覆盖", () => {
    expect(streamCovers(cursor, "15m", T0)).toBe(true);
    expect(streamCovers(cursor, "15m", T0 + 1)).toBe(false);
    expect(streamCovers(cursor, "15m", null)).toBe(false);
    expect(streamCovers(null, "15m", T0)).toBe(false);
  });
});
