import type { JSX } from "react";
import { Trans } from "@lingui/react/macro";

import { cn } from "@sigla/uikit/lib/utils";
import { Button } from "@sigla/uikit/ui/button";

import type {
  MarketConfig,
  RecentTrade,
  RecentTradesStatus,
  RecentTradeTraderLinks,
} from "../types";
import { hasRecentTradeParties } from "./recentTradeParties";
import { RecentTradeExplorerLink, RecentTradePartyMenu } from "./RecentTradePartyMenu";

export type RecentTradesListProps = {
  readonly market: MarketConfig;
  readonly trades: ReadonlyArray<RecentTrade>;
  readonly getExplorerTxUrl: (txHash: string) => string;
  /** 不传则成交行保持不可点，outcome 等消费方不用改。 */
  readonly traderLinks?: RecentTradeTraderLinks;
} & (
  | { readonly status: RecentTradesStatus; readonly onRetry: () => void }
  | { readonly status?: undefined; readonly onRetry?: undefined }
);

function formatTime(ms: number): string {
  return new Date(ms).toLocaleTimeString("en-GB", { hour12: false });
}

export function RecentTradesList({
  market,
  trades,
  status,
  onRetry,
  getExplorerTxUrl,
  traderLinks,
}: RecentTradesListProps): JSX.Element {
  return (
    // eslint-disable-next-line no-restricted-syntax -- 固定三列网格 + 可滚动 tbody（行约 24.5px）。DataTable 的 layout="table" 仍用自己的行高和空态，换过去会改成交列表
    <table className="flex h-full flex-col overflow-hidden" data-testid="recent-trades">
      <thead>
        <tr className="text-muted-foreground text-label grid grid-cols-[20%_40%_40%] px-3 py-2">
          <th className="text-left font-normal">
            <Trans>Price</Trans>
          </th>
          <th className="text-right font-normal">
            {market.baseUnitLabel ?? <Trans>Size ({market.baseCoin})</Trans>}
          </th>
          <th className="text-right font-normal">
            <Trans>Time</Trans>
          </th>
        </tr>
      </thead>
      {status === "ready" || (status === undefined && trades.length > 0) ? (
        <tbody className="block flex-1 overflow-y-auto">
          {trades.map((trade) => (
            <TradeRow
              key={
                trade.identity ??
                (trade.tid === undefined
                  ? `${String(trade.time)}-${trade.px}-${trade.sz}-${trade.side}`
                  : `${String(trade.time)}-${String(trade.tid)}`)
              }
              trade={trade}
              market={market}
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
              role={status === "failed" ? "alert" : status === undefined ? undefined : "status"}
            >
              {status === undefined && <Trans>Waiting for trades…</Trans>}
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

function TradeRow({
  trade,
  market,
  getExplorerTxUrl,
  traderLinks,
}: {
  trade: RecentTrade;
  market: MarketConfig;
  getExplorerTxUrl: (txHash: string) => string;
  traderLinks: RecentTradeTraderLinks | undefined;
}): JSX.Element {
  const tint = trade.side === "buy" ? "text-long" : "text-short";
  const clickable = hasRecentTradeParties(trade, traderLinks);
  return (
    <tr
      className={cn(
        "text-label grid h-[24.5px] grid-cols-[20%_40%_40%] items-center px-3 font-mono tabular-nums",
        clickable && "hover:bg-fill-3 relative",
      )}
      data-side={trade.side}
      data-testid="recent-trade-row"
    >
      <td className={cn("text-left", tint)} data-testid="recent-trade-price">
        {market.formatOfficialPrice(trade.px)}
      </td>
      <td className="text-right" data-testid="recent-trade-size">
        {market.formatSize(trade.sz)}
      </td>
      <td
        className="text-muted-foreground inline-flex items-center justify-end gap-1 text-right"
        data-testid="recent-trade-time"
      >
        {clickable && traderLinks !== undefined && (
          <RecentTradePartyMenu
            links={traderLinks}
            {...(trade.buyer === undefined ? {} : { buyer: trade.buyer })}
            {...(trade.seller === undefined ? {} : { seller: trade.seller })}
          />
        )}
        <span>{formatTime(trade.time)}</span>
        {trade.hasExplorerLink !== false && (
          <RecentTradeExplorerLink href={getExplorerTxUrl(trade.hash)} raised={clickable} />
        )}
      </td>
    </tr>
  );
}
