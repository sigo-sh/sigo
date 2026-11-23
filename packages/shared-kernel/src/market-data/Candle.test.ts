import { describe, expect, it } from "vitest";

import {
  HL_CANDLE_INTERVALS,
  intervalToMs,
  isCandleInterval,
  mapCandle,
  type CandleInterval,
} from "./Candle";

describe("Candle", () => {
  describe("isCandleInterval", () => {
    it("接受所有 HL_CANDLE_INTERVALS", () => {
      HL_CANDLE_INTERVALS.forEach((iv) => {
        expect(isCandleInterval(iv)).toBe(true);
      });
    });

    it("拒绝非法输入", () => {
      expect(isCandleInterval("2m")).toBe(false);
      expect(isCandleInterval(60)).toBe(false);
      expect(isCandleInterval(null)).toBe(false);
    });
  });

  describe("intervalToMs", () => {
    it("分钟 / 小时 / 天 / 周 / 月", () => {
      expect(intervalToMs("1m")).toBe(60_000);
      expect(intervalToMs("5m")).toBe(5 * 60_000);
      expect(intervalToMs("1h")).toBe(3600_000);
      expect(intervalToMs("4h")).toBe(4 * 3600_000);
      expect(intervalToMs("1d")).toBe(86_400_000);
      expect(intervalToMs("1w")).toBe(7 * 86_400_000);
      expect(intervalToMs("1M")).toBe(30 * 86_400_000);
    });

    it("覆盖所有 HL_CANDLE_INTERVALS（均 > 0）", () => {
      HL_CANDLE_INTERVALS.forEach((iv) => {
        expect(intervalToMs(iv)).toBeGreaterThan(0);
      });
    });
  });

  describe("mapCandle", () => {
    it("字段直拷，OHLCV 保持 string", () => {
      const raw = {
        t: 1_700_000_000_000,
        T: 1_700_000_059_999,
        s: "BTC",
        i: "1m" as CandleInterval,
        o: "42000.0",
        c: "42010.5",
        h: "42050.0",
        l: "41990.0",
        v: "12.34",
        n: 87,
      };
      expect(mapCandle(raw)).toEqual(raw);
      // OHLCV 不被转 number
      expect(typeof mapCandle(raw).o).toBe("string");
      expect(typeof mapCandle(raw).v).toBe("string");
    });
  });
});
