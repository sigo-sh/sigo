/**
 * Perp 市场定位串规范化（ADR-0180 §2）—— 交易 URL coin 段 / deeplink / 通知 coin ↔ universe 原样 coin。
 *
 * HL perp coin 大小写敏感（`kPEPE`），外部输入常见小写、`-USD` / `-USDC` 计价后缀；规范形 = universe
 * 里的 coin 原样（含 HIP-3 `dex:` 前缀）。先精确匹配，再大小写不敏感匹配（多个只差大小写时取
 * universe 序第一个，保证确定）。纯函数、React-free，按 markets 数组引用缓存索引。
 */
import { stripPerpQuoteSuffix } from "@sigla/shared-kernel";

import type { PerpMarket } from "../../domain/entities/PerpMarket";

type PerpLocatorMarket = Pick<PerpMarket, "coin">;

export interface ResolvedPerpLocator<Market extends PerpLocatorMarket = PerpMarket> {
  readonly market: Market;
  /** 规范定位串 = universe 原样 coin。 */
  readonly locator: string;
  /** 入参是否已是规范形；否 → 壳应 replace 到 {@link locator}。 */
  readonly isCanonical: boolean;
}

interface PerpLocatorIndex<Market> {
  readonly byCoin: ReadonlyMap<string, Market>;
  readonly byFoldedCoin: ReadonlyMap<string, Market>;
}

const indexes = new WeakMap<
  ReadonlyArray<PerpLocatorMarket>,
  PerpLocatorIndex<PerpLocatorMarket>
>();

function indexOf<Market extends PerpLocatorMarket>(
  markets: ReadonlyArray<Market>,
): PerpLocatorIndex<Market> {
  const cached = indexes.get(markets) as PerpLocatorIndex<Market> | undefined;
  if (cached) return cached;
  const byCoin = new Map<string, Market>();
  const byFoldedCoin = new Map<string, Market>();
  for (const market of markets) {
    byCoin.set(market.coin, market);
    const folded = market.coin.toLowerCase();
    if (!byFoldedCoin.has(folded)) byFoldedCoin.set(folded, market);
  }
  const index = { byCoin, byFoldedCoin };
  indexes.set(markets, index);
  return index;
}

/** 定位串 → universe 中唯一 perp 市场；查不到 → `null`（交 reconciler 回落默认）。 */
export function resolvePerpLocator<Market extends PerpLocatorMarket>(
  raw: string,
  markets: ReadonlyArray<Market>,
): ResolvedPerpLocator<Market> | null {
  const value = stripPerpQuoteSuffix(raw.trim());
  if (value.length === 0) return null;
  const index = indexOf(markets);
  const market = index.byCoin.get(value) ?? index.byFoldedCoin.get(value.toLowerCase());
  if (market === undefined) return null;
  return { market, locator: market.coin, isCanonical: raw === market.coin };
}
