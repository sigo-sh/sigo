/**
 * cryptoTaxonomy — crypto surface facet 的**分类学**（哪个 Gamma tag slug 属于哪个 facet 维度）。
 *
 * 这是**平台中立的 Gamma 领域知识**（「`1H` 是一个 cadence tag、`bitcoin` 是一个 coin tag」），
 * 不是**展示清单**——labels / icons / 顺序 / 显示哪几档是壳的 curated UI 关切（`cryptoFacets.ts`，
 * ADR-0049 平台中立门只发布分类学，不发布展示配置）。两处都列 slug 但语义正交：这里回答
 * 「这个 event 的 cadence 是什么」，壳回答「把 `1H` 标成『1 Hour』配时钟图标排第三」。
 *
 * slug 全部经 findings/02 对实况裸 gamma `tags[]` 实测坐实（⚠️ cadence 用 `1H`/`4h` 而非官网 BFF
 * 路由别名 `hourly`/`4hour`——裸 gamma event 的 `tags[]` 用前者）。React-free（domain 层铁律）。
 */

/** cadence facet 的 tag slug，**按窗口从短到长的 canonical 顺序**（派生 getter 命中优先序 + 倒计时窗口）。 */
export const CRYPTO_CADENCE_SLUGS = [
  "5M",
  "15M",
  "1H",
  "4h",
  "daily",
  "weekly",
  "monthly",
  "yearly",
] as const;
export type CryptoCadence = (typeof CRYPTO_CADENCE_SLUGS)[number];

/**
 * **滚动系列（rolling series）**的 cadence：同一系列同刻仅一个 live 实例（gamma 里同系列有大量
 * 未来预建窗口 + 已过期僵尸窗口）。这几档要 collapse 到「当前 live 窗口」一条（findings/03）。
 * 粗 cadence（daily+）不属此列——多窗口并存、不 collapse。
 * （= `CRYPTO_CADENCE_SLUGS` 头 4 档；显式重列而非 slice 以求判据一目了然，改 canonical 序时须同步。）
 * module-private：公开 API 是 `isRollingCadence`（无外部消费者直接引常量）。
 */
const ROLLING_CADENCE_SLUGS = ["5M", "15M", "1H", "4h"] as const;
const ROLLING_CADENCE_SET = new Set<string>(ROLLING_CADENCE_SLUGS);

/** 该 cadence slug 是否为滚动系列（需 collapse 到当前 live 实例）。 */
export function isRollingCadence(slug: string): boolean {
  return ROLLING_CADENCE_SET.has(slug);
}

/** coin facet 的 tag slug（canonical 顺序照官网 curated coin 档）。 */
export const CRYPTO_COIN_SLUGS = [
  "bitcoin",
  "ethereum",
  "solana",
  "xrp",
  "dogecoin",
  "bnb",
  "microstrategy",
] as const;
export type CryptoCoin = (typeof CRYPTO_COIN_SLUGS)[number];

/**
 * **标的资产名册**（asset registry）——「这个 event 讲的是哪个币」的**唯一真相源**（ADR-0079）。
 * 两个消费点共用：① updown 卡的简洁标题 ticker（票 16）② rolling 面的 curated 排序 index。
 *
 * `aliases` = 该资产在 Gamma **tag slug / event slug / seriesSlug 段**里出现过的全部写法。
 * ⚠️ **ticker 与全名两种形态都要列**——实测 5M/15M/4h 用 ticker（`btc-up-or-down-5m`）、
 * **1H 档混用全名**（`solana-up-or-down-hourly`、`bitcoin-multi-strikes-hourly`）。只列一种，
 * 1H 面会静默认不出（且 5M 面的测试全绿、抓不到）。
 */
export interface CryptoAssetDef {
  /** canonical 资产键（= 官方 curated 排序数组的元素）。 */
  readonly key: string;
  /** 展示 ticker（拼 `{ticker} Up or Down {cadence}` 简洁标题）。 */
  readonly ticker: string;
  /** tag slug / slug 段的全部写法（含 ticker 形态与全名形态）。 */
  readonly aliases: readonly string[];
}

/**
 * ⚠️ `hyperliquid` 的 coin tag **实测不落在 updown 事件上**（`hype-updown-5m` 的 `tags[]` 无任何 coin tag，
 * 2026-07-20 实测）——它只能靠 slug/seriesSlug 认出，这正是解析链必须三级的原因（见 `resolveCryptoAsset`）。
 * `microstrategy` 在册但**不在** curated 排序数组里（官方数组只有 7 个），排序时沉底。
 */
export const CRYPTO_ASSETS: readonly CryptoAssetDef[] = [
  { key: "btc", ticker: "BTC", aliases: ["bitcoin", "btc"] },
  { key: "eth", ticker: "ETH", aliases: ["ethereum", "eth"] },
  { key: "sol", ticker: "SOL", aliases: ["solana", "sol"] },
  { key: "xrp", ticker: "XRP", aliases: ["xrp"] },
  { key: "doge", ticker: "DOGE", aliases: ["dogecoin", "doge"] },
  { key: "hype", ticker: "HYPE", aliases: ["hyperliquid", "hype"] },
  { key: "bnb", ticker: "BNB", aliases: ["bnb"] },
  { key: "mstr", ticker: "MSTR", aliases: ["microstrategy", "mstr"] },
];

/**
 * **滚动面的 curated 资产序**——照抄官方前端 bundle 里的硬编码常量 `CRYPTO_ORDER`
 * （2026-07-20 从 polymarket.com 压缩 chunk 挖出，ADR-0079 附证据链）。
 *
 * 官方在 5M/15M/1H/4H 四个滚动档**丢弃服务端 `volume_24hr` 排序结果**、改按此数组下标重排；
 * 不在数组里的资产 index = +∞ 沉底。**与 `CRYPTO_ASSETS` 名册顺序刻意解耦**——名册是「有哪些资产」、
 * 本数组是「怎么排」，合并会让「往名册加个币」静默改变线上顺序。
 */
export const CRYPTO_UPDOWN_ORDER = ["btc", "eth", "sol", "xrp", "doge", "hype", "bnb"] as const;

/** `slug` 里是否出现该别名段（锚定分隔符：`^alias-` 或 `-alias-`，避免 `btc` 撞进 `btcx-…`）。 */
function slugHasAlias(slug: string, alias: string): boolean {
  return slug.startsWith(`${alias}-`) || slug.includes(`-${alias}-`);
}

/**
 * 解析一个事件讲的是哪个标的资产 → canonical `key`；认不出 → null。
 *
 * **三级链，顺序即优先级**（每级都对全名册横扫一遍再降级，不是逐资产纵向短路）：
 * 1. **coin tag**（最准——Gamma 人工标注的主体）
 * 2. `slug` 段别名
 * 3. `seriesSlug` 段别名
 *
 * 为什么必须 tag 优先：散文式 slug 会误判——`will-microstrategy-announce-selling-any-bitcoin-july-14-20`
 * 的 slug 含 `-bitcoin-`，纯 slug 判据会把它认成 BTC（**官方那套正则有同一个洞**，只因只在 updown 面用才
 * 不发作）；其 coin tag 是 `microstrategy`，tag 优先才判对。为什么必须有 slug/series 兜底：HYPE 无 coin tag。
 * 两条都是 2026-07-20 对 100 条真实 crypto 事件实测坐实的（ADR-0079）。
 */
export function resolveCryptoAsset(
  tags: readonly string[],
  slug: string,
  seriesSlug: string | null,
): string | null {
  for (const asset of CRYPTO_ASSETS) {
    if (asset.aliases.some((alias) => tags.includes(alias))) return asset.key;
  }
  for (const asset of CRYPTO_ASSETS) {
    if (asset.aliases.some((alias) => slugHasAlias(slug, alias))) return asset.key;
  }
  if (seriesSlug !== null) {
    for (const asset of CRYPTO_ASSETS) {
      if (asset.aliases.some((alias) => slugHasAlias(seriesSlug, alias))) return asset.key;
    }
  }
  return null;
}

/** 资产在 curated 序里的下标；不在册 / 认不出 → `+∞`（沉底，保其相对序）。 */
export function cryptoAssetOrderIndex(assetKey: string | null): number {
  if (assetKey === null) return Number.POSITIVE_INFINITY;
  const index = CRYPTO_UPDOWN_ORDER.indexOf(assetKey as (typeof CRYPTO_UPDOWN_ORDER)[number]);
  return index === -1 ? Number.POSITIVE_INFINITY : index;
}

/** market-type facet 的 tag slug（= 顶部类型 pills 的过滤维；findings/02 坐实真 slug）。 */
export const CRYPTO_MARKET_TYPE_SLUGS = [
  "up-or-down",
  "multi-strikes",
  "neg-risk",
  "hit-price",
] as const;
export type CryptoMarketType = (typeof CRYPTO_MARKET_TYPE_SLUGS)[number];

/** board / 子版块 facet 的 tag slug（本轮仅 `pre-market` 有真实可查 tag，findings/02）。 */
export const CRYPTO_BOARD_SLUGS = ["pre-market"] as const;
export type CryptoBoard = (typeof CRYPTO_BOARD_SLUGS)[number];

/**
 * 全部单选 facet slug（cadence + coin + board，**不含 market-type**——后者是正交的类型 pill 维，
 * 不进侧栏单选）。侧栏「All」= 无 facet，不在此列。
 */
export const CRYPTO_FACET_SLUGS = [
  ...CRYPTO_CADENCE_SLUGS,
  ...CRYPTO_COIN_SLUGS,
  ...CRYPTO_BOARD_SLUGS,
] as const;
export type CryptoFacetSlug = (typeof CRYPTO_FACET_SLUGS)[number];

const CADENCE_SET = new Set<string>(CRYPTO_CADENCE_SLUGS);
const COIN_SET = new Set<string>(CRYPTO_COIN_SLUGS);
const MARKET_TYPE_SET = new Set<string>(CRYPTO_MARKET_TYPE_SLUGS);
const FACET_SET = new Set<string>(CRYPTO_FACET_SLUGS);

export function isCryptoCadence(slug: string): slug is CryptoCadence {
  return CADENCE_SET.has(slug);
}
export function isCryptoCoin(slug: string): slug is CryptoCoin {
  return COIN_SET.has(slug);
}
export function isCryptoMarketType(slug: string): slug is CryptoMarketType {
  return MARKET_TYPE_SET.has(slug);
}
export function isCryptoFacetSlug(slug: string): slug is CryptoFacetSlug {
  return FACET_SET.has(slug);
}
