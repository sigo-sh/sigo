/**
 * 可发现 Perp Dex（ADR-0142 §4，CONTEXT.md「可发现 Perp Dex」）。
 *
 * 定义：validator 主 dex（恒在），加上至少有 1 个 live 资产按 {@link derivePerpAssetClass}
 * 归入 Crypto 或 TradFi 的 HIP-3 dex。它同时是选择器的收录集合和逐 dex 拉 asset ctx 的集合——
 * 请求数由数据自然限定（mainnet 2026-09-24 实测 4 个 HIP-3 dex），取代 ADR-0107 的手抄 DEX 名单。
 * 不变量：选择器里没有无行情的行。
 */
import { derivePerpAssetClass } from "./perpAssetClass";

interface PerpDexMember {
  readonly coin: string;
  /** `null` = validator 主 dex。 */
  readonly perpDex: string | null;
  readonly isDelisted: boolean;
}

/**
 * 从 multiverse 市场全集（`perpDexs` + `allPerpMetas` 投影）与 `perpCategories` 推导可发现的 HIP-3 dex。
 *
 * 主 dex 恒可发现，不在返回集合里（它的 ctx 走 `metaAndAssetCtxs` 单独一路）。
 * `categories` 未到时返回空集：宁可 HIP-3 晚一拍出现，也不先放进一批拉不到行情的行。
 */
export function deriveDiscoverablePerpDexes(
  markets: ReadonlyArray<PerpDexMember>,
  categories: ReadonlyMap<string, string> | undefined,
): ReadonlySet<string> {
  const dexes = new Set<string>();
  if (categories === undefined) return dexes;
  for (const market of markets) {
    if (market.perpDex === null || market.isDelisted || dexes.has(market.perpDex)) continue;
    if (derivePerpAssetClass(market, categories.get(market.coin)) !== null) {
      dexes.add(market.perpDex);
    }
  }
  return dexes;
}

/** 该市场是否进选择器：live，且属于主 dex 或可发现的 HIP-3 dex（dex 内无类别的资产也进）。 */
export function isDiscoverablePerpMarket(
  market: PerpDexMember,
  discoverableHip3Dexes: ReadonlySet<string>,
): boolean {
  if (market.isDelisted) return false;
  return market.perpDex === null || discoverableHip3Dexes.has(market.perpDex);
}
