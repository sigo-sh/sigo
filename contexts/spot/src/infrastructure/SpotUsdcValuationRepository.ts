/**
 * SpotUsdcValuationRepository — 一次 `spotMetaAndAssetCtxs` 读出 spot→USDC 估值器（服务端一次性读，
 * `@sigla/spot/server` 门；bot `hl__get_account` 的 spot 余额估值与 portfolio 账户模式汇总的 valuation 入参）。
 *
 * 拓扑（base / quote token）取 `meta.universe[i].tokens`，价格按 **`assetCtxs[j].coin`** 与 universe name（`@N` /
 * `PURR/USDC`，即 WS coin）配对——🔴 mainnet 的 ctxs 与 universe **不按下标对齐**（2026-10-24 实测 universe 338 条、
 * ctxs 1155 条、267 处错位，HYPE/USDC `@107` 在下标 105 上拿到的是 `@105` 的价），不能按下标取。
 * 与壳的 `useSpotUsdcValuation`（WS `spotAssetCtxs` 帧，同样按 coin 取）同一份 {@link SpotUsdcMarketIndex}，只是价格帧
 * 来自 REST 快照。
 * 见 https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/spot#retrieve-spot-asset-contexts
 */
import type { InfoClient } from "@nktkas/hyperliquid";

import { safeBNNullable } from "@sigla/shared-kernel/server";

import {
  SpotUsdcMarketIndex,
  type SpotUsdcMarketTopology,
  type SpotUsdcValuation,
} from "../domain/valuation/SpotUsdcValuation";

export class SpotUsdcValuationRepository {
  private readonly client: InfoClient;

  constructor(client: InfoClient) {
    this.client = client;
  }

  async getUsdcValuation(): Promise<SpotUsdcValuation> {
    const [meta, ctxs] = await this.client.spotMetaAndAssetCtxs();
    const markets: SpotUsdcMarketTopology[] = [];
    const markPx = new Map(ctxs.map((ctx) => [ctx.coin, ctx.markPx]));
    meta.universe.forEach((universe) => {
      const [baseTokenIdx, quoteTokenIdx] = universe.tokens;
      const baseToken = meta.tokens.find((token) => token.index === baseTokenIdx);
      if (baseToken === undefined || quoteTokenIdx === undefined) return;
      markets.push({
        name: baseToken.name.trim(),
        tokenIdx: baseToken.index,
        quoteTokenIdx,
        wsCoin: universe.name,
      });
    });
    const index = new SpotUsdcMarketIndex(markets);
    return index.valuationWith((wsCoin) => safeBNNullable(markPx.get(wsCoin)) ?? undefined);
  }
}
