import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { toSelectorMetrics, type PerpSelectorFacets } from "@sigla/market-selector";

import {
  fundingRowsForCoins,
  isFundingViewAvailable,
  pickMovers,
  resolveMarketsView,
  tabCounts,
} from "./marketsModel";

function perp(
  coin: string,
  metrics: { volume?: string; change?: string; oi?: string },
  overrides: Partial<PerpSelectorFacets> = {},
): PerpSelectorFacets {
  return {
    kind: "perp",
    key: `perp:${coin}`,
    ticker: coin,
    searchTerms: [],
    isFavorite: false,
    metrics: toSelectorMetrics({
      ...(metrics.volume === undefined ? {} : { volume24h: new BigNumber(metrics.volume) }),
      ...(metrics.change === undefined ? {} : { priceChange24h: new BigNumber(metrics.change) }),
      ...(metrics.oi === undefined ? {} : { openInterest: new BigNumber(metrics.oi) }),
    }),
    assetClass: { assetClass: "crypto", subClasses: [] },
    isHip3: false,
    isStrictVisible: true,
    isPreLaunch: false,
    listingOrder: { universe: "perp", ordinal: 0 },
    ...overrides,
  };
}

describe("isFundingViewAvailable / resolveMarketsView", () => {
  it("Spot 与 Outcome 没有资金费率：Funding 不可用，回落 Overview", () => {
    expect(isFundingViewAvailable("spot")).toBe(false);
    expect(isFundingViewAvailable("outcome")).toBe(false);
    expect(resolveMarketsView("spot", "funding")).toBe("overview");
    expect(resolveMarketsView("outcome", "funding")).toBe("overview");
  });

  it("其余分类保留所选视图", () => {
    for (const tab of ["favorites", "all", "crypto", "tradfi"] as const) {
      expect(isFundingViewAvailable(tab)).toBe(true);
      expect(resolveMarketsView(tab, "funding")).toBe("funding");
      expect(resolveMarketsView(tab, "overview")).toBe("overview");
    }
  });
});

describe("pickMovers", () => {
  const rows = [
    perp("BTC", { volume: "900", change: "0.01", oi: "5000" }),
    perp("ZEC", { volume: "100", change: "0.09", oi: "10" }),
    perp("NEAR", { volume: "50", change: "-0.04", oi: "20" }),
    perp("ETH", { volume: "800", change: "0.02", oi: "6000" }),
  ];

  it("四项各取排序预设的首行：成交额 / 涨幅 / 跌幅 / OI", () => {
    const movers = pickMovers(rows);
    expect(movers.map((m) => [m.kind, m.row.ticker])).toEqual([
      ["volume", "BTC"],
      ["gainers", "ZEC"],
      ["losers", "NEAR"],
      ["openInterest", "ETH"],
    ]);
  });

  it("只在 Strict 可见的 perp 里挑（spot / outcome / 非 Strict 不参与）", () => {
    const hidden = perp(
      "JUNK",
      { volume: "9999", change: "0.9", oi: "9999" },
      {
        isStrictVisible: false,
      },
    );
    expect(pickMovers([...rows, hidden]).map((m) => m.row.ticker)).not.toContain("JUNK");
  });

  it("没有 perp 时返回空", () => {
    expect(pickMovers([])).toEqual([]);
  });
});

describe("fundingRowsForCoins", () => {
  const row = (coin: string) => ({ coin }) as never;

  it("只留当前分类里的 perp coin，保持原顺序", () => {
    const rows = [row("BTC"), row("ETH"), row("SOL")];
    expect(fundingRowsForCoins(rows, new Set(["SOL", "BTC"]))).toEqual([rows[0], rows[2]]);
  });
});

describe("tabCounts", () => {
  it("按选择器成员口径数（Strict 只约束 All），Outcome 取外部传入的卡片数", () => {
    const rows = [
      perp("BTC", {}, { isFavorite: true }),
      perp(
        "NVDA",
        {},
        {
          assetClass: { assetClass: "tradfi", subClass: "stocks" },
          isHip3: true,
        },
      ),
      perp("HIDDEN", {}, { isStrictVisible: false }),
    ];
    expect(tabCounts(rows, 7)).toEqual({
      favorites: 1,
      all: 2,
      crypto: 2,
      tradfi: 1,
      spot: 0,
      outcome: 7,
    });
  });
});
