import { describe, expect, it } from "vitest";

import type { AssetCtx } from "./AssetCtx";
import { tickerFromAssetCtx } from "./Ticker";
import { marketTickerCardFields } from "./tickerCardFields";

const CTX: AssetCtx = {
  dayNtlVlm: "1000",
  funding: "0.0001",
  openInterest: "10",
  prevDayPx: "100",
  markPx: "110",
  midPx: null,
  oraclePx: "109",
  premium: null,
};

describe("marketTickerCardFields", () => {
  it("缺 ticker 返回 null", () => {
    expect(marketTickerCardFields(undefined)).toBeNull();
  });

  it("比率 ×100 成百分数，原始价格串原样", () => {
    const fields = marketTickerCardFields(tickerFromAssetCtx("BTC", CTX));
    expect(fields).toMatchObject({
      markPrice: "110",
      oraclePrice: "109",
      change24hPct: "10",
      fundingRatePct: "0.01",
    });
  });
});
