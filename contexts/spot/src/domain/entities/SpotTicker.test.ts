import { describe, expect, it } from "vitest";

import type { SpotAssetCtx } from "../SpotAssetCtx";
import { spotTickerFromAssetCtx } from "./SpotTicker";

const CTX: SpotAssetCtx = {
  coin: "HYPE/USDC",
  markPx: "32",
  midPx: "31.9",
  prevDayPx: "30",
  circulatingSupply: "1",
  dayNtlVlm: "1000",
};

describe("SpotTicker.funding8h", () => {
  it("spot 没有 funding，恒为 null", () => {
    expect(spotTickerFromAssetCtx(CTX).funding8h).toBeNull();
  });
});

describe("SpotTicker 金融派生", () => {
  it.each([
    ["110", "10", "0.1"],
    ["90", "-10", "-0.1"],
    ["100", "0", "0"],
  ])("价格 %s 相对昨日 100 的涨跌保留方向", (markPx, diff, ratio) => {
    const ticker = spotTickerFromAssetCtx({ ...CTX, markPx, prevDayPx: "100" });
    expect(ticker.dailyChange?.diff.toFixed()).toBe(diff);
    expect(ticker.dailyChange?.ratio.toFixed()).toBe(ratio);
    expect(ticker.priceChange24h.toFixed()).toBe(ratio);
  });

  it.each(["0", "-1", "invalid"])("昨日价格 %s 不产生无穷大或 NaN 涨跌", (prevDayPx) => {
    const ticker = spotTickerFromAssetCtx({ ...CTX, prevDayPx });
    expect(ticker.dailyChange).toBeNull();
    expect(ticker.priceChange24h.toFixed()).toBe("0");
  });

  it("市值乘法保留超过 JS 安全整数的有效位，且使用 mark 而非 mid", () => {
    const ticker = spotTickerFromAssetCtx({
      ...CTX,
      markPx: "0.123456789012345678",
      circulatingSupply: "1000000000000000000",
      midPx: "0.2",
    });
    expect(ticker.marketCap.toFixed()).toBe("123456789012345678");
  });
});

describe("SpotTicker.midDailyChange（midPx vs prevDayPx）", () => {
  it.each([
    ["110", "10", "0.1"],
    ["90", "-10", "-0.1"],
    ["100", "0", "0"],
  ])("mid %s 使用独立于 mark 的涨跌口径", (midPx, diff, ratio) => {
    const ticker = spotTickerFromAssetCtx({ ...CTX, midPx, prevDayPx: "100", markPx: "100" });
    expect(ticker.midDailyChange?.diff.toFixed()).toBe(diff);
    expect(ticker.midDailyChange?.ratio.toFixed()).toBe(ratio);
    expect(ticker.dailyChange?.ratio.toFixed()).toBe("0");
  });

  it("mark 无效不影响有效 mid；十进制减除保持 BigNumber 精度", () => {
    const ticker = spotTickerFromAssetCtx({
      ...CTX,
      midPx: "0.3",
      prevDayPx: "0.1",
      markPx: "NaN",
    });
    expect(ticker.midDailyChange?.diff.toFixed()).toBe("0.2");
    expect(ticker.midDailyChange?.ratio.toFixed()).toBe("2");
  });

  it.each([null, "", "NaN", "Infinity", "-Infinity", "0", "-1"])(
    "mid %s 不可用时保持 null，不伪造零涨跌",
    (midPx) => {
      const ticker = spotTickerFromAssetCtx({ ...CTX, midPx, prevDayPx: "100" });
      expect(ticker.midDailyChange).toBeNull();
    },
  );

  it.each(["0", "-1", "NaN", "Infinity", "-Infinity"])(
    "昨日价格 %s 不可用时保持 null",
    (prevDayPx) => {
      const ticker = spotTickerFromAssetCtx({ ...CTX, midPx: "110", prevDayPx });
      expect(ticker.midDailyChange).toBeNull();
    },
  );
});
