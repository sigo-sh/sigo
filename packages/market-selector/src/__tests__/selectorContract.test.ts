/**
 * 契约测试（spec §11）：同一份 fixture 下 tab 成员、子类可见性、搜索顺序、排序结果逐项钉死。
 * 两壳只要把读模型适配成同样的 facets，就拿到逐项一致的列表。
 */
import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { sortBySortPreset } from "../core/ordering";
import { selectMarkets } from "../core/selectMarkets";
import type { MarketSelectorMainTab, MarketSelectorSortPreset } from "../core/views";
import { toSelectorMetric, toSelectorMetrics, type SelectorFacets } from "../facets/selectorFacets";
import {
  DEFAULT_MARKET_SELECTOR_PREFERENCES,
  type MarketSelectorPreferences,
  type MarketSelectorSubTabs,
} from "../preferences/preferencesSchema";
import {
  keysOf,
  LISTING_FIXTURE,
  SELECTOR_FIXTURE,
  STRICT_HIDES_HIP3_FIXTURE,
} from "./selectorFixture";

function browse(
  mainTab: MarketSelectorMainTab,
  overrides: {
    readonly sortPreset?: MarketSelectorSortPreset;
    readonly subTabs?: Partial<MarketSelectorSubTabs>;
    readonly strict?: boolean;
    readonly searchQuery?: string;
    readonly facets?: ReadonlyArray<SelectorFacets>;
  } = {},
) {
  const preferences: MarketSelectorPreferences = {
    ...DEFAULT_MARKET_SELECTOR_PREFERENCES,
    mainTab,
    sortPreset: overrides.sortPreset ?? "volume",
    strict: overrides.strict ?? true,
    subTabs: { ...DEFAULT_MARKET_SELECTOR_PREFERENCES.subTabs, ...overrides.subTabs },
  };
  return selectMarkets(overrides.facets ?? SELECTOR_FIXTURE, {
    preferences,
    searchQuery: overrides.searchQuery ?? "",
  });
}

describe("tab 成员", () => {
  it("All = Perps（含 HIP-3 crypto 与类别未知的 HIP-3）+ Strict Spot，不含 Outcome，按成交额降序、缺失沉底", () => {
    expect(keysOf(browse("all").rows)).toEqual([
      "BTC",
      "HYPE/USDC",
      "ETH",
      "xyz:NVDA",
      "xyz:XYZ100",
      "UBTC/USDH",
      "MON",
      "para:BTCD",
      "INJ",
      "para:10Y",
      "PURR/USDC",
      "PONS",
      "para:AAOI",
    ]);
  });

  it("All 跟随 Strict 模式：开时只含 Strict spot，关时含全部 spot", () => {
    expect(keysOf(browse("all").rows)).not.toContain("SCAM/USDT");
    expect(keysOf(browse("all", { strict: false }).rows)).toEqual([
      "SCAM/USDT",
      "BTC",
      "HYPE/USDC",
      "ETH",
      "xyz:NVDA",
      "xyz:XYZ100",
      "UBTC/USDH",
      "MON",
      "para:BTCD",
      "INJ",
      "para:10Y",
      "PURR/USDC",
      "PONS",
      "para:AAOI",
    ]);
  });

  it("Favorites = 收藏的三类市场，不受 Strict 约束，计数常驻", () => {
    const selection = browse("favorites");
    expect(keysOf(browse("favorites", { strict: false }).rows)).toEqual(keysOf(selection.rows));
    expect(keysOf(selection.rows)).toEqual(["BTC", "HYPE/USDC", "xyz:NVDA", "outcome:1"]);
    expect(selection.favoritesCount).toBe(4);
    expect(browse("crypto").favoritesCount).toBe(4);
  });

  it("类别 tab 互斥：Crypto 只放主 DEX crypto perp，TradFi 只放 tradfi perp，Pre-launch 留在 Crypto", () => {
    expect(keysOf(browse("crypto").rows)).toEqual(["BTC", "ETH", "MON", "INJ", "PONS"]);
    expect(keysOf(browse("tradfi").rows)).toEqual(["xyz:NVDA", "xyz:XYZ100", "para:AAOI"]);
    const categoryTabs: ReadonlyArray<MarketSelectorMainTab> = [
      "crypto",
      "tradfi",
      "spot",
      "outcome",
    ];
    const appearances = categoryTabs.flatMap((tab) => keysOf(browse(tab, { strict: false }).rows));
    expect(new Set(appearances).size).toBe(appearances.length);
    expect(appearances).not.toContain("para:10Y");
    // HIP-3 的 crypto 类资产不进 Crypto（与 HL 官方同口径，ADR-0143），只留在 All 与搜索。
    expect(appearances).not.toContain("para:BTCD");
  });

  it("All 的 perp 跟随 Strict 可见性：开时剔除 Strict 不可见 perp，关时全部回来", () => {
    const facets = STRICT_HIDES_HIP3_FIXTURE;
    expect(keysOf(browse("all", { facets }).rows)).toEqual([
      "BTC",
      "HYPE/USDC",
      "ETH",
      "UBTC/USDH",
      "MON",
      "INJ",
      "PURR/USDC",
      "PONS",
    ]);
    expect(keysOf(browse("all", { facets, strict: false }).rows)).toEqual(
      keysOf(browse("all", { strict: false }).rows),
    );
  });

  it("逐行读 isStrictVisible：同 dex 内可见的留下、不可见的剔除（mainnet 形态）", () => {
    const facets = SELECTOR_FIXTURE.map((candidate) =>
      candidate.key === "xyz:XYZ100" ? { ...candidate, isStrictVisible: false } : candidate,
    );
    const keys = keysOf(browse("all", { facets }).rows);
    expect(keys).toContain("xyz:NVDA");
    expect(keys).toContain("para:BTCD");
    expect(keys).not.toContain("xyz:XYZ100");
  });

  it("Strict 不可见 perp 仍在 TradFi / Crypto / Favorites，与 Strict 开关无关", () => {
    const facets = STRICT_HIDES_HIP3_FIXTURE;
    for (const tab of ["tradfi", "crypto", "favorites"] as const) {
      const expected = keysOf(browse(tab).rows);
      expect(keysOf(browse(tab, { facets }).rows)).toEqual(expected);
      expect(keysOf(browse(tab, { facets, strict: false }).rows)).toEqual(expected);
    }
  });

  it("Spot 受 Strict 开关约束，Outcome 收全部 outcome", () => {
    expect(keysOf(browse("spot").rows)).toEqual(["HYPE/USDC", "UBTC/USDH", "PURR/USDC"]);
    expect(keysOf(browse("spot", { strict: false }).rows)).toEqual([
      "SCAM/USDT",
      "HYPE/USDC",
      "UBTC/USDH",
      "PURR/USDC",
    ]);
    expect(keysOf(browse("outcome").rows)).toEqual(["outcome:2", "outcome:1", "outcome:3"]);
  });
});

describe("选择器上架与 All tab 隐藏（spot）", () => {
  const facets = LISTING_FIXTURE;
  const MAIN_TABS: ReadonlyArray<MarketSelectorMainTab> = [
    "favorites",
    "all",
    "crypto",
    "tradfi",
    "spot",
    "outcome",
  ];

  it("不上架的 spot 行在每个 tab 都缺席，Strict 开关不影响", () => {
    for (const strict of [true, false]) {
      for (const tab of MAIN_TABS) {
        expect(keysOf(browse(tab, { facets, strict }).rows)).not.toContain("HIDE/QX");
      }
    }
  });

  it("不上架的 spot 行即使已收藏也不计入 Favorites 计数", () => {
    expect(browse("favorites", { facets }).favoritesCount).toBe(4);
  });

  it("不上架的 spot 行搜不到，Strict 开关不影响", () => {
    for (const strict of [true, false]) {
      expect(browse("all", { facets, strict, searchQuery: "hide" }).rows).toEqual([]);
      expect(browse("all", { facets, strict, searchQuery: "Unlisted" }).rows).toEqual([]);
    }
  });

  it("不上架的 spot 行不派生计价币子类", () => {
    expect(browse("spot", { facets, strict: false }).subTabs).not.toContain("QX");
  });

  it("All 隐藏的 spot 行只在 All 缺席：Strict 关时 Spot tab 与搜索照常", () => {
    expect(keysOf(browse("all", { facets, strict: false }).rows)).not.toContain("MEME/USDC");
    expect(keysOf(browse("spot", { facets, strict: false }).rows)).toContain("MEME/USDC");
    expect(keysOf(browse("all", { facets, strict: false, searchQuery: "meme" }).rows)).toEqual([
      "MEME/USDC",
    ]);
  });

  it("All 隐藏的 spot 行收藏后仍在 Favorites", () => {
    const favorited = facets.map((candidate) =>
      candidate.key === "MEME/USDC" ? { ...candidate, isFavorite: true } : candidate,
    );
    expect(keysOf(browse("favorites", { facets: favorited }).rows)).toContain("MEME/USDC");
  });

  it("其余行不受影响：All / Spot 与基础 fixture 逐项一致", () => {
    expect(keysOf(browse("all", { facets }).rows)).toEqual(keysOf(browse("all").rows));
    expect(keysOf(browse("spot", { facets }).rows)).toEqual(keysOf(browse("spot").rows));
  });
});

describe("子类", () => {
  it("只列有市场的子类，all 恒在首位，Crypto / TradFi 按固定词表顺序", () => {
    // meme 只由 HIP-3 的 para:BTCD 贡献，不计入 Crypto 子类。
    expect(browse("crypto").subTabs).toEqual(["all", "layer1", "defi"]);
    expect(browse("tradfi").subTabs).toEqual(["all", "stocks", "indices"]);
  });

  it("Spot 计价币与 Outcome 分类从数据派生；缺失分类归 other 且排末尾", () => {
    expect(browse("spot").subTabs).toEqual(["all", "USDC", "USDH"]);
    expect(browse("spot", { strict: false }).subTabs).toEqual(["all", "USDC", "USDH", "USDT"]);
    expect(browse("outcome").subTabs).toEqual(["all", "crypto", "sports", "other"]);
  });

  it("按子类过滤；Crypto 子类可多属", () => {
    expect(keysOf(browse("crypto", { subTabs: { crypto: "defi" } }).rows)).toEqual(["INJ", "PONS"]);
    expect(keysOf(browse("crypto", { subTabs: { crypto: "layer1" } }).rows)).toEqual([
      "BTC",
      "ETH",
      "INJ",
    ]);
    expect(keysOf(browse("tradfi", { subTabs: { tradfi: "stocks" } }).rows)).toEqual([
      "xyz:NVDA",
      "para:AAOI",
    ]);
    expect(keysOf(browse("spot", { subTabs: { spot: "USDH" } }).rows)).toEqual(["UBTC/USDH"]);
    expect(keysOf(browse("outcome", { subTabs: { outcome: "other" } }).rows)).toEqual([
      "outcome:3",
    ]);
  });

  it("偏好里的子类当轮派生不出来 → 按 all 展示", () => {
    const selection = browse("crypto", { subTabs: { crypto: "meme" } });
    expect(selection.activeSubTab).toBe("all");
    expect(selection.rows).toHaveLength(5);
  });

  it("All / Favorites 没有子类", () => {
    expect(browse("all").subTabs).toEqual([]);
    expect(browse("all").activeSubTab).toBeNull();
  });
});

describe("排序预设", () => {
  it("gainers / losers 方向相反，缺失在两个方向都沉底", () => {
    expect(keysOf(browse("all", { sortPreset: "gainers" }).rows)).toEqual([
      "MON",
      "INJ",
      "para:AAOI",
      "HYPE/USDC",
      "xyz:NVDA",
      "para:BTCD",
      "BTC",
      "UBTC/USDH",
      "para:10Y",
      "xyz:XYZ100",
      "ETH",
      "PURR/USDC",
      "PONS",
    ]);
    expect(keysOf(browse("all", { sortPreset: "losers" }).rows)).toEqual([
      "PURR/USDC",
      "ETH",
      "xyz:XYZ100",
      "para:10Y",
      "UBTC/USDH",
      "BTC",
      "para:BTCD",
      "xyz:NVDA",
      "HYPE/USDC",
      "para:AAOI",
      "INJ",
      "MON",
      "PONS",
    ]);
  });

  it("openInterest 在类别 tab 可用，缺失沉底", () => {
    const selection = browse("crypto", { sortPreset: "openInterest" });
    expect(selection.sortPreset).toBe("openInterest");
    expect(keysOf(selection.rows)).toEqual(["BTC", "ETH", "INJ", "PONS", "MON"]);
  });

  it("混排视图禁 OI：偏好为 OI 时 All / Favorites 按 volume 排，且不提供 OI 预设", () => {
    const selection = browse("all", { sortPreset: "openInterest" });
    expect(selection.sortPreset).toBe("volume");
    expect(selection.sortPresets).toEqual(["volume", "gainers", "losers"]);
    expect(keysOf(selection.rows)).toEqual(keysOf(browse("all").rows));
    expect(browse("favorites", { sortPreset: "openInterest" }).sortPreset).toBe("volume");
  });

  it("收藏不在其他 tab 置顶；预设只改顺序不改成员", () => {
    const crypto = browse("crypto", { sortPreset: "losers" });
    expect(keysOf(crypto.rows)[0]).toBe("ETH");
    expect([...keysOf(crypto.rows)].sort()).toEqual([...keysOf(browse("crypto").rows)].sort());
  });

  it("结果与输入顺序无关：同值按成交额、再按 key 兜底", () => {
    const reversed = [...SELECTOR_FIXTURE].reverse();
    for (const tab of ["all", "favorites", "crypto", "tradfi", "spot", "outcome"] as const) {
      for (const sortPreset of ["volume", "gainers", "losers", "openInterest"] as const) {
        expect(keysOf(browse(tab, { sortPreset, facets: reversed }).rows)).toEqual(
          keysOf(browse(tab, { sortPreset }).rows),
        );
      }
    }
    const tied = SELECTOR_FIXTURE.filter(
      (facets) => facets.key === "PURR/USDC" || facets.key === "ETH",
    ).map((facets) => ({
      ...facets,
      metrics: { ...facets.metrics, priceChange24h: 0 },
    }));
    expect(keysOf(sortBySortPreset(tied, "gainers"))).toEqual(["ETH", "PURR/USDC"]);
  });

  it("NaN 指标按缺失处理", () => {
    const withNaN = SELECTOR_FIXTURE.map((facets) =>
      facets.key === "BTC"
        ? { ...facets, metrics: { ...facets.metrics, volume24h: Number.NaN } }
        : facets,
    );
    expect(keysOf(browse("crypto", { facets: withNaN }).rows).at(-1)).toBe("BTC");
  });

  it("toSelectorMetrics：三项一次降为排序指标，缺省字段 ⇒ null", () => {
    expect(
      toSelectorMetrics({
        volume24h: new BigNumber("2500"),
        priceChange24h: new BigNumber("-0.2"),
        openInterest: new BigNumber(Number.NaN),
      }),
    ).toEqual({ volume24h: 2500, priceChange24h: -0.2, openInterest: null });
    expect(toSelectorMetrics({ volume24h: new BigNumber("10") })).toEqual({
      volume24h: 10,
      priceChange24h: null,
      openInterest: null,
    });
  });

  it("toSelectorMetric：缺失 / NaN / ±Infinity / 超出 double 范围 ⇒ null，其余原值", () => {
    expect(toSelectorMetric(null)).toBeNull();
    expect(toSelectorMetric(undefined)).toBeNull();
    expect(toSelectorMetric(new BigNumber(Number.NaN))).toBeNull();
    expect(toSelectorMetric(new BigNumber(Number.POSITIVE_INFINITY))).toBeNull();
    expect(toSelectorMetric(new BigNumber("-Infinity"))).toBeNull();
    expect(toSelectorMetric(new BigNumber("1e400"))).toBeNull();
    expect(toSelectorMetric(new BigNumber("-0.0123"))).toBe(-0.0123);
    expect(toSelectorMetric(new BigNumber("1663226707.8745794296"))).toBe(1663226707.8745794);
  });
});

describe("全局搜索", () => {
  it("忽略当前 tab；三档相关度：ticker 相等 > ticker 前缀 > 其他子串", () => {
    const selection = browse("tradfi", { searchQuery: "btc" });
    expect(selection.view).toBe("search");
    expect(keysOf(selection.rows)).toEqual(["BTC", "outcome:1", "para:BTCD", "UBTC/USDH"]);
    expect(selection.subTabs).toEqual([]);
    expect(selection.activeSubTab).toBeNull();
  });

  it("同档按 24h 成交额降序，缺失沉底；dex 名命中", () => {
    expect(keysOf(browse("all", { searchQuery: "para" }).rows)).toEqual([
      "para:BTCD",
      "para:10Y",
      "para:AAOI",
    ]);
    expect(keysOf(browse("all", { searchQuery: "xyz" }).rows)).toEqual(["xyz:XYZ100", "xyz:NVDA"]);
  });

  it("大小写不敏感、首尾空白忽略；匹配显示名与 outcome 问题文本", () => {
    expect(keysOf(browse("all", { searchQuery: "  Bit " }).rows)).toEqual(["BTC", "UBTC/USDH"]);
    expect(keysOf(browse("all", { searchQuery: "SF" }).rows)).toEqual(["outcome:2"]);
  });

  it("范围遵守 Strict 模式：开时搜不到非 Strict spot，关时能搜到；与当前 tab 无关", () => {
    expect(browse("spot", { searchQuery: "scam" }).rows).toEqual([]);
    expect(keysOf(browse("crypto", { strict: false, searchQuery: "scam" }).rows)).toEqual([
      "SCAM/USDT",
    ]);
  });

  it("范围遵守 Strict 模式：开时搜不到 Strict 不可见 perp，关时能搜到", () => {
    const facets = STRICT_HIDES_HIP3_FIXTURE;
    expect(browse("tradfi", { facets, searchQuery: "xyz" }).rows).toEqual([]);
    expect(keysOf(browse("tradfi", { facets, searchQuery: "btc" }).rows)).toEqual([
      "BTC",
      "outcome:1",
      "UBTC/USDH",
    ]);
    expect(keysOf(browse("tradfi", { facets, strict: false, searchQuery: "xyz" }).rows)).toEqual([
      "xyz:XYZ100",
      "xyz:NVDA",
    ]);
  });

  it("纯空白不进入搜索态", () => {
    expect(browse("crypto", { searchQuery: "   " }).view).toBe("crypto");
  });
});

describe("视图语义", () => {
  it("列模板随视图切换；混排视图显示类型徽章，Strict 开关只在 All 与 Spot", () => {
    expect(browse("all").columns).toEqual(["market", "lastPrice", "change24h", "volume24h"]);
    expect(browse("all", { searchQuery: "btc" }).columns).toEqual([
      "market",
      "lastPrice",
      "change24h",
      "volume24h",
    ]);
    expect(browse("crypto").columns).toEqual([
      "market",
      "lastPrice",
      "change24h",
      "funding8h",
      "volume24h",
      "openInterest",
    ]);
    expect(browse("spot").columns).toEqual([
      "market",
      "lastPrice",
      "change24h",
      "volume24h",
      "marketCap",
    ]);
    expect(browse("outcome").columns).toEqual(["market", "chance", "volume24h", "openInterest"]);
    expect(browse("favorites").showsKindBadge).toBe(true);
    expect(browse("tradfi").showsKindBadge).toBe(false);
    const toggleTabs: ReadonlyArray<MarketSelectorMainTab> = ["all", "spot"];
    const hiddenTabs: ReadonlyArray<MarketSelectorMainTab> = [
      "crypto",
      "tradfi",
      "outcome",
      "favorites",
    ];
    for (const tab of toggleTabs) expect(browse(tab).showsStrictToggle).toBe(true);
    for (const tab of hiddenTabs) expect(browse(tab).showsStrictToggle).toBe(false);
    expect(browse("all", { searchQuery: "btc" }).showsStrictToggle).toBe(false);
  });
});
