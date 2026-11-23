/**
 * 契约 fixture：三类市场混排，覆盖 spec §1 / §4 / §5 的每条边界。
 * 两壳适配器的接口测试只需证明「读模型 → 这类记录」正确，后续行为由本包契约测试钉死。
 */
import BigNumber from "bignumber.js";

import {
  toSelectorMetrics,
  type OutcomeSelectorFacets,
  type PerpSelectorFacets,
  type SelectorFacets,
  type SelectorMetrics,
  type SpotSelectorFacets,
} from "../facets/selectorFacets";

function metrics(
  volume24h: string | null,
  priceChange24h: string | null,
  openInterest: string | null,
): SelectorMetrics {
  // 与壳同路：读模型 BigNumber 经 `toSelectorMetrics` 降为排序用 number。
  const bn = (value: string | null) => (value === null ? null : new BigNumber(value));
  return toSelectorMetrics({
    volume24h: bn(volume24h),
    priceChange24h: bn(priceChange24h),
    openInterest: bn(openInterest),
  });
}

function perp(
  key: string,
  overrides: Partial<Omit<PerpSelectorFacets, "kind" | "key">> &
    Pick<PerpSelectorFacets, "metrics">,
): PerpSelectorFacets {
  return {
    kind: "perp",
    key,
    ticker: key.includes(":") ? (key.split(":")[1] ?? key) : key,
    searchTerms: [],
    isFavorite: false,
    assetClass: { assetClass: "crypto", subClasses: [] },
    isHip3: key.includes(":"),
    isStrictVisible: true,
    isPreLaunch: false,
    listingOrder: {
      universe: key.includes(":") ? `perp:${key.split(":")[0] ?? ""}` : "perp",
      ordinal: 0,
    },
    ...overrides,
  };
}

function spot(
  key: string,
  overrides: Partial<Omit<SpotSelectorFacets, "kind" | "key">> &
    Pick<SpotSelectorFacets, "metrics">,
): SpotSelectorFacets {
  return {
    kind: "spot",
    key,
    ticker: key.split("/")[0] ?? key,
    searchTerms: [],
    isFavorite: false,
    quote: key.split("/")[1] ?? "USDC",
    isStrict: true,
    isSelectorListed: true,
    isHiddenFromAllTab: false,
    listingOrder: { universe: "spot", ordinal: 0 },
    ...overrides,
  };
}

function outcome(
  key: string,
  overrides: Partial<Omit<OutcomeSelectorFacets, "kind" | "key">> &
    Pick<OutcomeSelectorFacets, "metrics" | "ticker">,
): OutcomeSelectorFacets {
  return {
    kind: "outcome",
    key,
    searchTerms: [],
    isFavorite: false,
    outcomeCategory: null,
    ...overrides,
  };
}

export const SELECTOR_FIXTURE: ReadonlyArray<SelectorFacets> = [
  perp("BTC", {
    assetClass: { assetClass: "crypto", subClasses: ["layer1"] },
    searchTerms: ["Bitcoin"],
    isFavorite: true,
    metrics: metrics("900", "0.02", "500"),
  }),
  perp("ETH", {
    assetClass: { assetClass: "crypto", subClasses: ["layer1"] },
    searchTerms: ["Ethereum"],
    metrics: metrics("700", "-0.03", "400"),
  }),
  perp("INJ", {
    assetClass: { assetClass: "crypto", subClasses: ["layer1", "defi"] },
    metrics: metrics("50", "0.10", "20"),
  }),
  perp("PONS", {
    assetClass: { assetClass: "crypto", subClasses: ["defi"] },
    metrics: metrics("5", null, "1"),
  }),
  // Pre-launch：留在 Crypto，名单外 → 只在 Crypto · All。
  perp("MON", {
    isPreLaunch: true,
    metrics: metrics("80", "0.50", null),
  }),
  perp("xyz:NVDA", {
    assetClass: { assetClass: "tradfi", subClass: "stocks" },
    searchTerms: ["NVIDIA", "xyz", "ai", "semiconductor"],
    isFavorite: true,
    metrics: metrics("600", "0.04", "300"),
  }),
  perp("xyz:XYZ100", {
    assetClass: { assetClass: "tradfi", subClass: "indices" },
    searchTerms: ["xyz"],
    metrics: metrics("300", "-0.01", "200"),
  }),
  perp("para:AAOI", {
    assetClass: { assetClass: "tradfi", subClass: "stocks" },
    searchTerms: ["para"],
    metrics: metrics(null, "0.07", "10"),
  }),
  // HIP-3 crypto 类资产：不进 Crypto（也不贡献 meme 子类），只进 All 与搜索。
  perp("para:BTCD", {
    assetClass: { assetClass: "crypto", subClasses: ["meme"] },
    searchTerms: ["para"],
    metrics: metrics("60", "0.03", "25"),
  }),
  // HIP-3 类别未知：只进 All 与搜索。
  perp("para:10Y", {
    assetClass: null,
    searchTerms: ["para", "rates"],
    metrics: metrics("40", "0.001", "30"),
  }),
  spot("HYPE/USDC", {
    searchTerms: ["Hyperliquid"],
    isFavorite: true,
    metrics: metrics("800", "0.06", null),
  }),
  spot("PURR/USDC", {
    metrics: metrics("20", "-0.20", null),
  }),
  spot("UBTC/USDH", {
    searchTerms: ["Unit Bitcoin"],
    metrics: metrics("100", "0.01", null),
  }),
  // 非 strict：只在关掉 Strict 的 Spot tab 出现。
  spot("SCAM/USDT", {
    isStrict: false,
    metrics: metrics("10000", "3", null),
  }),
  outcome("outcome:1", {
    ticker: "BTC-15M",
    searchTerms: ["Will BTC be above 100k in 15 minutes?"],
    outcomeCategory: "crypto",
    isFavorite: true,
    metrics: metrics("70", null, "60"),
  }),
  outcome("outcome:2", {
    ticker: "SUPERBOWL",
    searchTerms: ["Who wins the Super Bowl? SF ARI"],
    outcomeCategory: "sports",
    metrics: metrics("400", null, "90"),
  }),
  outcome("outcome:3", {
    ticker: "MISC",
    searchTerms: ["Uncategorised question"],
    outcomeCategory: null,
    metrics: metrics(null, null, null),
  }),
];

/**
 * testnet 视角的同一份市场：Strict 隐藏全部 HIP-3（壳按 perps 谓词填 `isStrictVisible`）。
 * 选择器包只读布尔，不认识网络；这里用它钉 All / 搜索 × Strict × perp 可见性。
 */
export const STRICT_HIDES_HIP3_FIXTURE: ReadonlyArray<SelectorFacets> = SELECTOR_FIXTURE.map(
  (facets) =>
    facets.kind === "perp" && facets.isHip3 ? { ...facets, isStrictVisible: false } : facets,
);

/**
 * 加两条 spot 行钉「选择器上架」与「All tab 隐藏」：本包只读布尔，判据由 spot context 给（壳透传）。
 * 不上架行故意设成 Strict + 收藏 + 搜得到，证明它在任何视图都缺席；All 隐藏行设成非 Strict，
 * 证明 Strict 关时它仍不进 All。
 */
export const LISTING_FIXTURE: ReadonlyArray<SelectorFacets> = [
  ...SELECTOR_FIXTURE,
  spot("HIDE/QX", {
    isSelectorListed: false,
    isFavorite: true,
    searchTerms: ["Unlisted pair"],
    metrics: metrics("5000", "0.01", null),
  }),
  spot("MEME/USDC", {
    isStrict: false,
    isHiddenFromAllTab: true,
    metrics: metrics("3000", "0.02", null),
  }),
];

export function keysOf(facets: ReadonlyArray<SelectorFacets>): ReadonlyArray<string> {
  return facets.map((candidate) => candidate.key);
}
