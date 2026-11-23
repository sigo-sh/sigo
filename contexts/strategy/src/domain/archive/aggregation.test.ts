import { describe, expect, it } from "vitest";

import { recordedCandles } from "../../testing/fakeHyperliquid";
import type { ArchiveCandle } from "../value-objects/marketData";
import { TIMEFRAME_MS } from "../value-objects/timeframe";
import { AGGREGATED_INTERVALS, aggregateFrom, bucketStart, combineBucket } from "./aggregation";
import { reconcileCandles } from "./reconciliation";

// 15m → 1h / 4h / 1d 聚合：口径以 HL 原生 K 线为准（预录夹具 = 同一时段 HL 的 15m 与原生长周期，2026-11-01 录制）。

const M15 = TIMEFRAME_MS["15m"];

function candle(time: number, ohlcv: [string, string, string, string, string]): ArchiveCandle {
  const [open, high, low, close, volume] = ohlcv;
  return { time, open, high, low, close, volume };
}

describe("15m 聚合与 HL 原生长周期逐根一致（预录 mainnet 数据）", () => {
  it.each(["BTC", "XTEN"])("%s：1h / 4h / 1d 每一根齐全的桶都对得上", (coin) => {
    const base = recordedCandles(coin, "15m");
    const until = (base.at(-1)?.time ?? 0) + M15;
    for (const interval of AGGREGATED_INTERVALS) {
      const native = recordedCandles(coin, interval);
      // 新币第一桶不齐（上线前没有 15m），从第一个齐全的桶起聚合；之前的那根只能用 HL 原生（见 continuity.ts）。
      const first = base[0]?.time ?? 0;
      const aligned = bucketStart(first, interval);
      const from = aligned === first ? first : aligned + TIMEFRAME_MS[interval];
      const { candles, incomplete } = aggregateFrom(base, interval, from, until);
      expect(incomplete).toBe(false);
      expect(candles.length).toBeGreaterThan(0);
      const mismatches = reconcileCandles({
        archived: candles,
        native,
        from,
        to: until,
        archivedThrough: from + candles.length * TIMEFRAME_MS[interval],
      });
      expect(mismatches, `${coin} ${interval}`).toEqual([]);
    }
  });

  it("XTEN 有零成交的 15m（v = 0，OHLC 是上一根收盘占位）：长周期的开 / 高 / 低不取占位价", () => {
    const base = recordedCandles("XTEN", "15m");
    const hour = Date.UTC(2026, 9, 31, 22);
    const parts = base.filter((row) => row.time >= hour && row.time < hour + TIMEFRAME_MS["1h"]);
    expect(parts[0]?.volume).toBe("0.0");
    const native = recordedCandles("XTEN", "1h").find((row) => row.time === hour);
    expect(combineBucket(hour, parts)).toMatchObject({
      open: native?.open,
      low: native?.low,
      high: native?.high,
    });
    // 占位价若参与聚合，open 会是上一根收盘、low 会被拉低。
    expect(parts[0]?.open).not.toBe(native?.open);
  });
});

describe("聚合边界", () => {
  const hour = Date.UTC(2026, 0, 5, 3);

  it("桶按 UTC 对齐：4h 落在 00/04/…，1d 落在 00:00", () => {
    expect(new Date(bucketStart(Date.UTC(2026, 0, 5, 7, 45), "4h")).toISOString()).toBe(
      "2026-01-05T04:00:00.000Z",
    );
    expect(new Date(bucketStart(Date.UTC(2026, 0, 5, 23, 59), "1d")).toISOString()).toBe(
      "2026-01-05T00:00:00.000Z",
    );
    expect(() => aggregateFrom([], "1h", hour + M15, hour + TIMEFRAME_MS["1h"])).toThrow();
  });

  it("OHLCV：开 = 首根、收 = 末根、高低按数值比（不按字符串）、量按十进制精确求和", () => {
    const parts = [
      candle(hour, ["9.5", "9.9", "9.1", "9.8", "0.1"]),
      candle(hour + M15, ["9.8", "10.2", "9.7", "10.0", "0.2"]),
      candle(hour + 2 * M15, ["10.0", "10.1", "8.95", "9.0", "0.3"]),
      candle(hour + 3 * M15, ["9.0", "9.3", "9.0", "9.2", "1.4"]),
    ];
    const { candles, next } = aggregateFrom(parts, "1h", hour, hour + TIMEFRAME_MS["1h"]);
    expect(candles).toEqual([
      { time: hour, open: "9.5", high: "10.2", low: "8.95", close: "9.2", volume: "2" },
    ]);
    expect(next).toBe(hour + TIMEFRAME_MS["1h"]);
  });

  it("缺根：停在不齐的桶，后面齐全的桶也不出（只追加，得等前面补齐）", () => {
    const full = (start: number) =>
      [0, 1, 2, 3].map((index) => candle(start + index * M15, ["1", "1", "1", "1", "1"]));
    const second = hour + TIMEFRAME_MS["1h"];
    const third = second + TIMEFRAME_MS["1h"];
    const parts = [
      ...full(hour),
      ...full(second).filter((_, index) => index !== 2),
      ...full(third),
    ];
    const result = aggregateFrom(parts, "1h", hour, third + TIMEFRAME_MS["1h"]);
    expect(result.candles.map((row) => row.time)).toEqual([hour]);
    expect(result).toMatchObject({ next: second, incomplete: true });
  });

  it("末桶还没收齐（15m 只收到一半）：不出，也不算缺口", () => {
    const parts = [0, 1].map((index) => candle(hour + index * M15, ["1", "1", "1", "1", "1"]));
    expect(aggregateFrom(parts, "1h", hour, hour + 2 * M15)).toEqual({
      candles: [],
      next: hour,
      incomplete: false,
    });
  });

  it("全桶零成交：OHLC 取占位价，量为 0", () => {
    const parts = [0, 1, 2, 3].map((index) =>
      candle(hour + index * M15, ["0.2815", "0.2815", "0.2815", "0.2815", "0.0"]),
    );
    expect(combineBucket(hour, parts)).toEqual({
      time: hour,
      open: "0.2815",
      high: "0.2815",
      low: "0.2815",
      close: "0.2815",
      volume: "0",
    });
  });

  it("乱序或重复的 15m 是上游错误，直接抛", () => {
    const parts = [
      candle(hour + M15, ["1", "1", "1", "1", "1"]),
      candle(hour, ["1", "1", "1", "1", "1"]),
    ];
    expect(() => aggregateFrom(parts, "1h", hour, hour + TIMEFRAME_MS["1h"])).toThrow();
  });
});
