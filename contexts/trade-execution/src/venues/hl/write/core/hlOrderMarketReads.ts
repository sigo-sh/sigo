import { passesSymbolWhitelist } from "@sigla/agent-tooling";
import type { PerpOrderMarket } from "@sigla/perps/server";

import type { HlOrderMarket } from "../../calculators/hlOrderQuote";
import type { HlOrderMarketType } from "../../protocol/hlOrderProtocol";
import { resolveSpotMarket } from "../../read/hlMarketMappers";
import { resolveCoin } from "../../read/hlPerpMappers";
import type { HlReaders } from "../../read/hlReaders";

// 写管线解析「模型给的币」→ 下单市场（下单 / 平仓 SIGLA-1832，TWAP SIGLA-1838 共用）：perp = 主 DEX、未下架；spot = 只放 USDC pair（金额与
// notional 以 USDC 计，其它 quote 的金额不是 USD，稳定币不默认 1:1）。

export interface HlResolvedMarket {
  readonly market: HlOrderMarket;
  /** 给人看的市场名：perp = ticker，spot = `BASE/USDC`（HIP-1 token 名过白名单清洗，不过即用 wire coin）。 */
  readonly label: string;
  /** perp 才有：该币的杠杆上限 / 是否只许逐仓。 */
  readonly perp: Pick<PerpOrderMarket, "maxLeverage" | "onlyIsolated"> | null;
  /** spot 才有：base / quote 的 token 下标（查余额用）。 */
  readonly spot: { readonly baseToken: number; readonly quoteToken: number } | null;
}

/** 没有这个市场 → null；读失败照抛（调用方归 connector_unavailable）。 */
export async function readOrderMarket(
  readers: HlReaders,
  marketType: HlOrderMarketType,
  requested: string,
): Promise<HlResolvedMarket | null> {
  if (marketType === "perp") {
    const markets = await readers.perpOrderMarkets();
    const coin = resolveCoin(markets, requested);
    const market = coin === null ? undefined : markets.get(coin);
    if (market === undefined || market.isDelisted) return null;
    return {
      market: {
        marketType: "perp",
        coin: market.coin,
        assetId: market.assetIndex,
        szDecimals: market.szDecimals,
        markPx: market.markPx,
        midPx: market.midPx,
      },
      label: market.coin,
      perp: { maxLeverage: market.maxLeverage, onlyIsolated: market.onlyIsolated },
      spot: null,
    };
  }
  const spot = resolveSpotMarket(await readers.spotMarkets(), requested);
  if (spot === null || spot.quote !== "USDC" || spot.ticker === null) return null;
  return {
    market: {
      marketType: "spot",
      coin: spot.wsCoin,
      assetId: 10_000 + spot.assetIndex,
      szDecimals: spot.szDecimals,
      markPx: spot.ticker.markPx.toFixed(),
    },
    label: passesSymbolWhitelist(spot.base) ? `${spot.base}/USDC` : spot.wsCoin,
    perp: null,
    spot: { baseToken: spot.baseTokenIdx, quoteToken: spot.quoteTokenIdx },
  };
}

/** 白名单可匹配的标识：perp = coin；spot = wire coin + 显示名（`BASE/USDC`）+ 基础币。 */
export function marketSymbolsOf(
  marketType: HlOrderMarketType,
  coin: string,
  label: string,
): string[] {
  if (marketType === "perp") return [coin];
  const [base] = label.split("/");
  return [coin, label, ...(base === undefined ? [] : [base])];
}
