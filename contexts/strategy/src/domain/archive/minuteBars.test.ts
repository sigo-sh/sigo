import { describe, expect, it } from "vitest";

import sampleMinuteHours from "../../infrastructure/archive/sample/candles-BTC-1m-2026-11-17.json";
import nativeFiveMinutes from "../../testing/fixtures/hl-BTC-5m-2026-11-17.json";
import type { ArchiveCandle } from "../value-objects/marketData";
import { TIMEFRAME_MS } from "../value-objects/timeframe";
import { minuteBars, minuteCoverageOf, minuteSpanOf } from "./minuteBars";
import { reconcileCandles } from "./reconciliation";

// 1m → 5m（SIG-206）：口径以 HL 原生 5m 为准。夹具是同一个 UTC 日（2026-11-17）HL mainnet 的 BTC 原生 1m 与原生 5m（2026-11-19
// 录制）；零成交与缺子线用合成数据。

const M1 = TIMEFRAME_MS["1m"];
const M5 = TIMEFRAME_MS["5m"];
const DAY = Date.UTC(2026, 10, 17);

function row([time, open, high, low, close, volume, n]: readonly (string | number)[]) {
  return {
    time: Number(time),
    open: String(open),
    high: String(high),
    low: String(low),
    close: String(close),
    volume: String(volume),
    ...(n === undefined ? {} : { n: Number(n) }),
  } satisfies ArchiveCandle;
}

const minutes = sampleMinuteHours.flatMap((hour) => hour.candles.map(row));

function flat(time: number, close: string, volume = "0.0"): ArchiveCandle {
  return { time, open: close, high: close, low: close, close, volume, n: 0 };
}

describe("1m → 5m 与 HL 原生 5m 逐根一致（预录 mainnet BTC 一整天）", () => {
  it("288 根全对得上（开高低收、成交量、笔数）", () => {
    const native = nativeFiveMinutes.candles.map(row);
    const bars = minuteBars(minutes, "5m", DAY, DAY + TIMEFRAME_MS["1d"]);
    expect(bars).toHaveLength(288);
    expect(
      reconcileCandles({
        archived: bars,
        native,
        from: DAY,
        to: DAY + TIMEFRAME_MS["1d"],
        archivedThrough: DAY + TIMEFRAME_MS["1d"],
      }),
    ).toEqual([]);
    expect(bars.every((bar) => bar.n !== undefined)).toBe(true);
  });

  it("1m 原样按开盘时刻筛区间", () => {
    const bars = minuteBars(minutes, "1m", DAY + 5 * M1, DAY + 8 * M1);
    expect(bars.map((bar) => bar.time)).toEqual([DAY + 5 * M1, DAY + 6 * M1, DAY + 7 * M1]);
  });
});

describe("5m 的聚合规则（合成数据）", () => {
  it("零成交子线不参与开高低；全桶零成交用前收占位（同 combineBucket）", () => {
    const parts = [
      flat(DAY, "100.0"),
      {
        time: DAY + M1,
        open: "101.0",
        high: "103.0",
        low: "99.0",
        close: "102.0",
        volume: "2.0",
        n: 3,
      },
      flat(DAY + 2 * M1, "102.0"),
      {
        time: DAY + 3 * M1,
        open: "102.0",
        high: "102.5",
        low: "98.0",
        close: "98.5",
        volume: "1.5",
        n: 2,
      },
      flat(DAY + 4 * M1, "98.5"),
      ...[5, 6, 7, 8, 9].map((index) => flat(DAY + index * M1, "98.5")),
    ];
    expect(minuteBars(parts, "5m", DAY, DAY + 2 * M5)).toEqual([
      { time: DAY, open: "101.0", high: "103.0", low: "98.0", close: "98.5", volume: "3.5", n: 5 },
      { time: DAY + M5, open: "98.5", high: "98.5", low: "98.5", close: "98.5", volume: "0", n: 0 },
    ]);
  });

  it("缺子线的桶不出，前后齐全的桶照出", () => {
    const parts = [0, 1, 2, 3, 4, 5, 6, 8, 9, 10, 11, 12, 13, 14].map((index) =>
      flat(DAY + index * M1, "100.0", "1.0"),
    );
    expect(minuteBars(parts, "5m", DAY, DAY + 3 * M5).map((bar) => bar.time)).toEqual([
      DAY,
      DAY + 2 * M5,
    ]);
  });

  it("桶首缺子线、或区间外开盘的桶都不出", () => {
    const parts = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((index) => flat(DAY + index * M1, "1.0"));
    expect(minuteBars(parts, "5m", DAY, DAY + 2 * M5).map((bar) => bar.time)).toEqual([DAY + M5]);
    expect(minuteBars(parts, "5m", DAY + M5 + 1, DAY + 2 * M5)).toEqual([]);
  });

  it("乱序或重复的输入是上游错误", () => {
    expect(() =>
      minuteBars([flat(DAY + M1, "1.0"), flat(DAY, "1.0")], "5m", DAY, DAY + M5),
    ).toThrow(/ascending/);
  });
});

describe("分钟周期的区间与覆盖", () => {
  it("读 5m 要的 1m 区间：两端向上对齐到整桶", () => {
    expect(minuteSpanOf("5m", DAY + M1, DAY + 7 * M1)).toEqual({
      from: DAY + M5,
      to: DAY + 2 * M5,
    });
    expect(minuteSpanOf("5m", DAY, DAY + M5)).toEqual({ from: DAY, to: DAY + M5 });
    expect(minuteSpanOf("1m", DAY + 1, DAY + M1)).toEqual({ from: DAY + M1, to: DAY + M1 });
  });

  it("5m 覆盖 = 1m 覆盖向内对齐到整桶；不足一桶为空", () => {
    expect(minuteCoverageOf({ from: DAY + 3 * M1, to: DAY + 13 * M1 }, "5m")).toEqual({
      from: DAY + M5,
      to: DAY + 2 * M5,
    });
    expect(minuteCoverageOf({ from: DAY + M1, to: DAY + 4 * M1 }, "5m")).toBeNull();
    expect(minuteCoverageOf({ from: DAY + M1, to: DAY + 4 * M1 }, "1m")).toEqual({
      from: DAY + M1,
      to: DAY + 4 * M1,
    });
  });
});
