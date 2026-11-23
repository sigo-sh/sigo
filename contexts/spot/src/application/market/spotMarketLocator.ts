/**
 * Spot 市场定位串（Spot Market Locator）—— 交易 URL coin 段 ↔ 唯一 `SpotMarket`（SIGLA-1020，ADR-0167）。
 *
 * 规范形镜像官方 UI：`{BASE 显示名}/{QUOTE 显示名}`（如 `USDT/USDC`）；同一显示名 pair 对应多个
 * 市场时，base token index 最大者拿显示名（官方实测：testnet `ENA/USDC` → UUENA 1474 `@1357`、
 * `BTC/USDC` → UNIT 1129 `@1054`），其余落 canonical `wsCoin`（`@1269`），保证每个市场都可达。
 *
 * 解析顺序：① 显示名 pair → ② `wsCoin`（`@NNN`）→ ③ L1 名 pair（Sigla 旧链接兼容入口，需 canonicalize）。
 * 定位串只是 URL / 导航入参；身份仍是 `wsCoin`。纯函数、React-free，按 markets 数组引用缓存索引。
 */
import { parseSpotLocator } from "@sigla/shared-kernel";

import type { SpotMarket } from "../../domain/entities/SpotMarket";

export interface ResolvedSpotMarketLocator {
  readonly market: SpotMarket;
  /** 该市场的规范定位串（URL coin 段）。 */
  readonly locator: string;
  /** 入参是否已是规范形；否 → 壳应 replace 到 {@link locator}。 */
  readonly isCanonical: boolean;
}

interface SpotMarketLocatorIndex {
  readonly byDisplayPair: ReadonlyMap<string, SpotMarket>;
  readonly byWsCoin: ReadonlyMap<string, SpotMarket>;
  readonly byL1Pair: ReadonlyMap<string, SpotMarket>;
}

/** 撞车胜者：base token index 大者胜；同 base（只剩 quote 撞名）再比 quote index、asset index，保证确定。 */
function outranks(candidate: SpotMarket, incumbent: SpotMarket): boolean {
  if (candidate.tokenIdx !== incumbent.tokenIdx) return candidate.tokenIdx > incumbent.tokenIdx;
  if (candidate.quoteTokenIdx !== incumbent.quoteTokenIdx) {
    return candidate.quoteTokenIdx > incumbent.quoteTokenIdx;
  }
  return candidate.assetIndex > incumbent.assetIndex;
}

function putWinner(map: Map<string, SpotMarket>, key: string, market: SpotMarket): void {
  const incumbent = map.get(key);
  if (incumbent === undefined || outranks(market, incumbent)) map.set(key, market);
}

const indexes = new WeakMap<ReadonlyArray<SpotMarket>, SpotMarketLocatorIndex>();

function indexOf(markets: ReadonlyArray<SpotMarket>): SpotMarketLocatorIndex {
  const cached = indexes.get(markets);
  if (cached) return cached;
  const byDisplayPair = new Map<string, SpotMarket>();
  const byWsCoin = new Map<string, SpotMarket>();
  const byL1Pair = new Map<string, SpotMarket>();
  for (const market of markets) {
    putWinner(byDisplayPair, market.displayName, market);
    byWsCoin.set(market.wsCoin, market);
    putWinner(byL1Pair, `${market.name}/${market.quote}`, market);
  }
  const index = { byDisplayPair, byWsCoin, byL1Pair };
  indexes.set(markets, index);
  return index;
}

function locatorIn(index: SpotMarketLocatorIndex, market: SpotMarket): string {
  return index.byDisplayPair.get(market.displayName) === market
    ? market.displayName
    : market.wsCoin;
}

/** 市场 → 规范定位串：显示名胜者 → 显示名 pair；否则 → `wsCoin`。 */
export function spotMarketLocator(market: SpotMarket, markets: ReadonlyArray<SpotMarket>): string {
  return locatorIn(indexOf(markets), market);
}

/** 定位串 → 唯一市场；语法非法（含 ≥3 段 splat）或当前网络查无此市场 → `null`。 */
export function resolveSpotMarketLocator(
  raw: string,
  markets: ReadonlyArray<SpotMarket>,
): ResolvedSpotMarketLocator | null {
  const parsed = parseSpotLocator(raw);
  if (parsed === null) return null;
  const index = indexOf(markets);
  const market =
    parsed.kind === "asset"
      ? index.byWsCoin.get(parsed.wsCoin)
      : (index.byDisplayPair.get(parsed.pair) ??
        index.byWsCoin.get(parsed.pair) ??
        index.byL1Pair.get(parsed.pair));
  if (market === undefined) return null;
  const locator = locatorIn(index, market);
  return { market, locator, isCanonical: raw === locator };
}

const quoteDisplayNames = new WeakMap<ReadonlyArray<SpotMarket>, ReadonlyMap<string, string>>();

/**
 * 计价币 facet 键（L1 名 `SpotMarket.quote`）→ chip 文案（显示名 `quoteDisplayName`），如 mainnet
 * `USDT0` → `USDT`。facet 键不变、只换文案（spot CONTEXT「Spot 计价币 facet」）。
 */
export function spotQuoteDisplayNames(
  markets: ReadonlyArray<SpotMarket>,
): ReadonlyMap<string, string> {
  const cached = quoteDisplayNames.get(markets);
  if (cached) return cached;
  const labels = new Map(markets.map((market) => [market.quote, market.quoteDisplayName]));
  quoteDisplayNames.set(markets, labels);
  return labels;
}
