import { describe, expect, it } from "vitest";

import type { AssetCtx } from "../../domain/entities/AssetCtx";
import { PerpMarket } from "../../domain/entities/PerpMarket";
import type { PredictedFundingsDto } from "../../infrastructure/catalog/predictedFundingsDto";
import { projectFundingComparisonRows } from "./projectFundingComparisonRows";

function market(coin: string, isDelisted = false): PerpMarket {
  return new PerpMarket({
    coin,
    assetIndex: 0,
    szDecimals: 2,
    maxLeverage: 20,
    onlyIsolated: false,
    isDelisted,
    perpDex: null,
  });
}

function ctx(openInterest: string, oraclePx: string): AssetCtx {
  return {
    dayNtlVlm: "0",
    funding: "0",
    openInterest,
    prevDayPx: "0",
    markPx: "0",
    midPx: "0",
    oraclePx,
    premium: "0",
  };
}

describe("projectFundingComparisonRows", () => {
  const predictedFundings: PredictedFundingsDto = [
    {
      coin: "BTC",
      hl: { fundingRate: "-0.0000443", fundingIntervalHours: 1 },
      binance: { fundingRate: "0.0001", fundingIntervalHours: 8 },
      bybit: { fundingRate: "0.00005", fundingIntervalHours: 8 },
    },
    {
      coin: "DELISTED",
      hl: { fundingRate: "0.0001", fundingIntervalHours: 1 },
      binance: { fundingRate: "0.0001", fundingIntervalHours: 8 },
    },
    {
      coin: "NODATA",
      hl: { fundingRate: "0.0001", fundingIntervalHours: 1 },
      // Binance 与 Bybit 都无数据 → 整行不显示
    },
    {
      coin: "UNKNOWN",
      hl: { fundingRate: "0.0001", fundingIntervalHours: 1 },
      binance: { fundingRate: "0.0001", fundingIntervalHours: 8 },
      // 不在 mainDexMarketsByCoin（universe 里没有）→ 不显示
    },
  ];

  const mainDexMarketsByCoin = new Map([
    ["BTC", market("BTC")],
    ["DELISTED", market("DELISTED", true)],
    ["NODATA", market("NODATA")],
    // UNKNOWN 故意不在 universe 里
  ]);

  const assetCtxsByCoin = new Map([
    ["BTC", ctx("100", "50000")],
    ["DELISTED", ctx("10", "100")],
    ["NODATA", ctx("10", "100")],
  ]);

  it("已下架的币不显示", () => {
    const rows = projectFundingComparisonRows(
      predictedFundings,
      mainDexMarketsByCoin,
      assetCtxsByCoin,
    );
    expect(rows.some((row) => row.coin === "DELISTED")).toBe(false);
  });

  it("Binance 与 Bybit 都无数据的币不显示", () => {
    const rows = projectFundingComparisonRows(
      predictedFundings,
      mainDexMarketsByCoin,
      assetCtxsByCoin,
    );
    expect(rows.some((row) => row.coin === "NODATA")).toBe(false);
  });

  it("不在主 DEX universe 里的 coin 不显示", () => {
    const rows = projectFundingComparisonRows(
      predictedFundings,
      mainDexMarketsByCoin,
      assetCtxsByCoin,
    );
    expect(rows.some((row) => row.coin === "UNKNOWN")).toBe(false);
  });

  it("OI 名义价值 = openInterest × oraclePx", () => {
    const rows = projectFundingComparisonRows(
      predictedFundings,
      mainDexMarketsByCoin,
      assetCtxsByCoin,
    );
    const btc = rows.find((row) => row.coin === "BTC");
    expect(btc?.oiUsd.toFixed(0)).toBe("5000000");
  });
});
