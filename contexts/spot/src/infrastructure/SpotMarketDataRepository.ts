/**
 * SpotMarketDataRepository — spot 行情的一次性 REST 读（服务端，`@sigla/spot/server` 门；bot `hl__get_markets` /
 * `hl__get_market`）。壳的实时行情走 WS `spotAssetCtxs` feed，不经这里。
 *
 * 拓扑（base / quote token）取 `meta.universe[i].tokens`，行情按 **`assetCtxs[j].coin`** 与 universe name（`@N` /
 * `PURR/USDC`，即 WS coin）配对——🔴 mainnet 的 ctxs 与 universe **不按下标对齐**（同 {@link SpotUsdcValuationRepository}
 * 的实测，SIGLA-1657），不能按下标取。
 * 见 https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/spot#retrieve-spot-asset-contexts
 */
import type { InfoClient } from "@nktkas/hyperliquid";

import { spotTokenDisplayName, type Network } from "@sigla/shared-kernel/server";

import { SpotTicker } from "../domain/entities/SpotTicker";
import type { RawLevel, SpotL2BookSnapshot } from "./spotChannels";

/** 一个 spot pair 的拓扑 + 当帧行情。 */
export interface SpotMarketSnapshot {
  /** HL universe name（`@107` / `PURR/USDC`）：l2Book / 下单 / WS 用的协议标识。 */
  readonly wsCoin: string;
  /** `spotMeta.universe[i].index`：下单 asset id = 10000 + 它（https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/asset-ids）。 */
  readonly assetIndex: number;
  /** base token 的 `szDecimals`（下单数量精度）。 */
  readonly szDecimals: number;
  /** base token 的 HL `name`（已 trim）。第三方部署的短标识，消费方按自己的信任规则处理。 */
  readonly base: string;
  readonly baseTokenIdx: number;
  readonly quote: string;
  readonly quoteTokenIdx: number;
  /** ctxs 里没有同名 coin 的条目 → null（不借邻位的价）。 */
  readonly ticker: SpotTicker | null;
}

/** 一个 spot token 在名单里的身份（群聊绑定解析用，SIGLA-2298）。 */
export interface SpotTokenUniverseEntry {
  /** 部署交易的全局唯一 hash（小写）。 */
  readonly tokenId: string;
  readonly index: number;
  /** HL L1 名（已 trim，协议身份；HIP-1 不保证唯一）。 */
  readonly name: string;
  /** Spot Token Display Name（官方显示名表未命中 = L1 名，ADR-0167）。 */
  readonly displayName: string;
  /** 是某个在架 pair 的 base（交易页可交易全集同一判据：base + quote token 都存在即有效 pair）。 */
  readonly tradableBase: boolean;
}

export class SpotMarketDataRepository {
  private readonly client: InfoClient;

  constructor(client: InfoClient) {
    this.client = client;
  }

  async getMarkets(): Promise<ReadonlyArray<SpotMarketSnapshot>> {
    const [meta, ctxs] = await this.client.spotMetaAndAssetCtxs();
    const ctxByCoin = new Map(ctxs.map((ctx) => [ctx.coin, ctx]));
    const tokens = new Map(meta.tokens.map((token) => [token.index, token]));
    return meta.universe.flatMap((universe): SpotMarketSnapshot[] => {
      const [baseTokenIdx, quoteTokenIdx] = universe.tokens;
      const base = baseTokenIdx === undefined ? undefined : tokens.get(baseTokenIdx);
      const quote = quoteTokenIdx === undefined ? undefined : tokens.get(quoteTokenIdx);
      if (base === undefined || quote === undefined) return [];
      const ctx = ctxByCoin.get(universe.name);
      return [
        {
          wsCoin: universe.name,
          assetIndex: universe.index,
          szDecimals: base.szDecimals,
          base: base.name.trim(),
          baseTokenIdx: base.index,
          quote: quote.name.trim(),
          quoteTokenIdx: quote.index,
          ticker:
            ctx === undefined
              ? null
              : new SpotTicker({
                  coin: universe.name,
                  markPx: ctx.markPx,
                  prevDayPx: ctx.prevDayPx,
                  dayNtlVlm: ctx.dayNtlVlm,
                  circulatingSupply: ctx.circulatingSupply,
                  midPx: ctx.midPx,
                }),
        },
      ];
    });
  }

  /**
   * 全部 spot token + 是否可交易（`spotMeta`）。HIP-1 名字不唯一，消费方按 tokenId 认身份：
   * https://hyperliquid.gitbook.io/hyperliquid-docs/hyperliquid-improvement-proposals-hips/hip-1-native-token-standard
   */
  async getTokenUniverse(network: Network): Promise<ReadonlyArray<SpotTokenUniverseEntry>> {
    const meta = await this.client.spotMeta();
    const indexes = new Set(meta.tokens.map((token) => token.index));
    const bases = new Set(
      meta.universe.flatMap((pair) => {
        const [base, quote] = pair.tokens;
        return base !== undefined && quote !== undefined && indexes.has(base) && indexes.has(quote)
          ? [base]
          : [];
      }),
    );
    return meta.tokens.map((token) => {
      const name = token.name.trim();
      return {
        tokenId: token.tokenId.toLowerCase(),
        index: token.index,
        name,
        displayName: spotTokenDisplayName(network, token.index, name),
        tradableBase: bases.has(token.index),
      };
    });
  }

  /**
   * 一次 `l2Book` 快照（每侧至多 20 档）。`nSigFigs` 缺省 = full precision；聚合档首档不是真实 BBO，价差取 full
   * precision 那一份。
   * @see https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#l2-book-snapshot
   */
  async getL2Book(
    wsCoin: string,
    nSigFigs?: 2 | 3 | 4 | 5,
  ): Promise<SpotL2BookSnapshot | undefined> {
    const book = await this.client.l2Book(
      nSigFigs === undefined ? { coin: wsCoin } : { coin: wsCoin, nSigFigs },
    );
    if (book === null) return undefined;
    const toLevels = (side: ReadonlyArray<{ px: string; sz: string }>): RawLevel[] =>
      side.map((level) => ({ px: level.px, sz: level.sz }));
    return {
      coin: wsCoin,
      time: book.time,
      bids: toLevels(book.levels[0]),
      asks: toLevels(book.levels[1]),
    };
  }
}
