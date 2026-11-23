import type { SpotRecentTradesResult } from "@sigla/spot";
import type { RecentTrade } from "@sigla/widgets";

/**
 * spot 成交流 DTO → widget 成交行。
 * 价格和数量保留 feed 原始字符串；买卖方只附加读模型行（`rows`，与 `trades` 同序）已经解码的地址。
 */
export function toWidgetSpotTrades({
  trades,
  rows,
}: Pick<SpotRecentTradesResult, "trades" | "rows">): ReadonlyArray<RecentTrade> {
  return trades.map((trade, index) => {
    const party = rows[index];
    return {
      px: trade.px,
      sz: trade.sz,
      side: trade.side,
      hash: trade.hash,
      time: trade.time,
      tid: trade.tid,
      ...(party?.buyer === undefined ? {} : { buyer: party.buyer }),
      ...(party?.seller === undefined ? {} : { seller: party.seller }),
    };
  });
}
