/**
 * RecentTradesView —— 最近成交列表（最新在顶，上限 50）。
 *
 * 时间用 `Date.toLocaleTimeString` HH:mm:ss；buy 绿、sell 红。
 * - `RecentTradesView({ market })`：自洽，内部 `useRecentTrades(market.coin)` 行情层直订
 *   （多订阅者由 feed refcount 共享一份 WS 订阅，重复订阅无成本）。
 * - `RecentTradesList({ market, trades })`：展示型，吃外部 trades。
 */
import type { JSX } from "react";
import { Trans } from "@lingui/react/macro";

import {
  useOrderBookPriceFormatterState,
  useRecentTrades,
  type PerpMarket,
  type PerpTrade,
  type RecentTradesResult,
} from "@sigla/perps";
import { ACTIVE_MARKET_DATA_DEMAND, type Numeric } from "@sigla/shared-kernel";
import { cn } from "@sigla/uikit/lib/utils";
import { Button } from "@sigla/uikit/ui/button";
import {
  hasRecentTradeParties,
  RecentTradeExplorerLink,
  RecentTradePartyMenu,
  type RecentTradeTraderLinks,
} from "@sigla/widgets";

import { platformRuntime } from "@/boot/platformRuntime";
import { useRecentTradeTraderLinks } from "@/platform/routing/useOpenTrader";

export interface RecentTradesViewProps {
  readonly market: PerpMarket;
}

export interface RecentTradesListProps {
  readonly market: PerpMarket;
  readonly formatPrice: (value: Numeric) => string;
  readonly status: RecentTradesResult["status"];
  readonly onRetry: () => void;
  readonly trades: ReadonlyArray<PerpTrade>;
  readonly getExplorerTxUrl: (txHash: string) => string;
  readonly traderLinks?: RecentTradeTraderLinks;
}

function formatTime(ms: number): string {
  return new Date(ms).toLocaleTimeString("en-GB", { hour12: false });
}

export function RecentTradesView({ market }: RecentTradesViewProps): JSX.Element {
  const recentTrades = useRecentTrades(market.coin, ACTIVE_MARKET_DATA_DEMAND);
  const priceFormatting = useOrderBookPriceFormatterState(market, ACTIVE_MARKET_DATA_DEMAND);
  const traderLinks = useRecentTradeTraderLinks();
  const isTradesPrecisionPending =
    recentTrades.status === "ready" && !priceFormatting.isReferencePriceReady;
  return (
    <RecentTradesList
      market={market}
      formatPrice={priceFormatting.formatPrice}
      status={isTradesPrecisionPending ? "loading" : recentTrades.status}
      onRetry={recentTrades.retry}
      trades={isTradesPrecisionPending ? [] : recentTrades.trades}
      getExplorerTxUrl={(hash) => platformRuntime.network.getExplorerTxUrl(hash)}
      traderLinks={traderLinks}
    />
  );
}

export function RecentTradesList({
  market,
  formatPrice,
  status,
  onRetry,
  trades,
  getExplorerTxUrl,
  traderLinks,
}: RecentTradesListProps): JSX.Element {
  return (
    // eslint-disable-next-line no-restricted-syntax -- 固定三列网格 + 可滚动 tbody（行约 24.5px）。DataTable 的 layout="table" 仍用自己的行高和空态，换过去会改成交列表
    <table className="flex h-full flex-col overflow-hidden" data-testid="recent-trades">
      <thead>
        <tr className="text-muted-foreground text-caption grid grid-cols-[20%_40%_40%] px-3 py-2">
          <th className="text-left font-normal">
            <Trans>Price</Trans>
          </th>
          <th className="text-right font-normal">
            <Trans>Size ({market.baseSymbol})</Trans>
          </th>
          <th className="text-right font-normal">
            <Trans>Time</Trans>
          </th>
        </tr>
      </thead>
      {status === "ready" ? (
        <tbody className="block flex-1 overflow-y-auto">
          {trades.map((trade) => (
            <Row
              key={trade.identity}
              trade={trade}
              market={market}
              formatPrice={formatPrice}
              getExplorerTxUrl={getExplorerTxUrl}
              traderLinks={traderLinks}
            />
          ))}
        </tbody>
      ) : (
        <tbody>
          <tr>
            <td
              className="text-muted-foreground text-label p-4 text-center"
              colSpan={3}
              data-testid="recent-trades-empty"
              role={status === "failed" ? "alert" : "status"}
            >
              {status === "loading" && <Trans>Loading</Trans>}
              {status === "failed" && (
                <div className="flex flex-col items-center gap-2">
                  <Trans>Something went wrong fetching this data.</Trans>
                  <Button
                    size="small"
                    variant="outline"
                    onClick={onRetry}
                    data-testid="recent-trades-retry"
                  >
                    <Trans>Retry</Trans>
                  </Button>
                </div>
              )}
              {status === "empty" && <Trans>No data yet</Trans>}
            </td>
          </tr>
        </tbody>
      )}
    </table>
  );
}

function Row({
  trade,
  market,
  formatPrice,
  getExplorerTxUrl,
  traderLinks,
}: {
  trade: PerpTrade;
  market: PerpMarket;
  formatPrice: (value: Numeric) => string;
  getExplorerTxUrl: (txHash: string) => string;
  traderLinks: RecentTradeTraderLinks | undefined;
}): JSX.Element {
  const tint = trade.side === "buy" ? "text-long" : "text-short";
  const clickable = hasRecentTradeParties(trade, traderLinks);
  return (
    <tr
      className={cn(
        "text-caption grid h-[24.5px] grid-cols-[20%_40%_40%] items-center px-3 font-mono tabular-nums",
        clickable && "hover:bg-fill-3 relative",
      )}
      data-side={trade.side}
      data-testid="recent-trade-row"
    >
      <td className={cn("text-left", tint)}>{formatPrice(trade.price)}</td>
      <td className="text-right">{market.formatSizeFormatted(trade.size)}</td>
      <td className="text-muted-foreground inline-flex items-center justify-end gap-1 text-right">
        {clickable && traderLinks !== undefined && (
          <RecentTradePartyMenu
            links={traderLinks}
            {...(trade.buyer === undefined ? {} : { buyer: trade.buyer })}
            {...(trade.seller === undefined ? {} : { seller: trade.seller })}
          />
        )}
        <span>{formatTime(trade.timestamp)}</span>
        {trade.hasExplorerLink && (
          <RecentTradeExplorerLink href={getExplorerTxUrl(trade.hash)} raised={clickable} />
        )}
      </td>
    </tr>
  );
}
