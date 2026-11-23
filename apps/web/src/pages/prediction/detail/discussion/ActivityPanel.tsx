import { useState, type ReactElement, type ReactNode } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import BigNumber from "bignumber.js";
import { ExternalLink } from "lucide-react";

import type { PredictionEventTrade, UseEventTradesResult } from "@sigla/prediction";
import { eventTradeRenderKey } from "@sigla/prediction/shell";
import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import { Skeleton } from "@sigla/uikit/ui/skeleton";

import {
  ActivityFilters,
  type ActivityMarketOption,
  type ActivityMinimumUsd,
} from "./ActivityFilters";
import { ActivityPagination } from "./ActivityPagination";
import {
  avatarColorClass,
  avatarInitial,
  formatActivityAge,
  formatActivityPrice,
  formatActivityShares,
  formatActivityUsd,
  profileDisplayText,
} from "./commentFormat";

export interface ActivityPanelProps {
  /** `useEventTrades` 的完整产物；纯件自身不发请求。 */
  readonly activity: UseEventTradesResult;
  /** 当前 event 的已知 market；单项时 market selector 自动隐藏。 */
  readonly markets: readonly ActivityMarketOption[];
  /** 截到分钟的外部时钟，保证 render 纯且测试可确定。 */
  readonly nowMs: number;
}

/**
 * ActivityPanel — event-scoped all-participant REST/RTDS feed 的纯渲染面（ADR-0090 / #72）。
 *
 * 筛选只作用于已加载页，底部 sentinel 继续按 offset 取更早成交。上游没有可证明的唯一 row id，
 * 同 transaction 多行必须全留；synthetic render key 只稳定当前展示行实例，不能用于跨源 join、
 * 持久化或冒充协议 identity。
 */
const MINIMUM_USD: Readonly<Record<Exclude<ActivityMinimumUsd, "none">, BigNumber>> = {
  "10": new BigNumber("10"),
  "100": new BigNumber("100"),
  "1000": new BigNumber("1000"),
  "10000": new BigNumber("10000"),
  "100000": new BigNumber("100000"),
};

export type { ActivityMarketOption } from "./ActivityFilters";

export function ActivityPanel({ activity, markets, nowMs }: ActivityPanelProps): ReactElement {
  const [marketId, setMarketId] = useState("all");
  const [minimumUsd, setMinimumUsd] = useState<ActivityMinimumUsd>("none");
  if (activity.isError) return <ActivityFailure onRetry={activity.refetch} />;
  if (activity.isLoading) return <ActivityPanelLoading />;
  const selectedMarket = markets.find((market) => market.id === marketId) ?? null;
  const selectedAssetIds =
    selectedMarket === null ? null : new Set<string>(selectedMarket.assetIds);
  const minimum = minimumUsd === "none" ? null : MINIMUM_USD[minimumUsd];
  const visibleTrades = activity.trades.filter(
    (trade) =>
      (selectedAssetIds === null || selectedAssetIds.has(trade.assetId)) &&
      (minimum === null || trade.usdAmount.isGreaterThanOrEqualTo(minimum)),
  );
  const rowKeyOccurrences = new Map<string, number>();

  return (
    <div className="flex flex-col gap-2" data-testid="prediction-activity">
      {activity.isLive && (
        <span className="text-muted-foreground text-caption flex items-center justify-end gap-1.5 font-semibold">
          <span aria-hidden="true" className="bg-long size-1.5 rounded-full" />
          <Trans>Live</Trans>
        </span>
      )}
      {!activity.isLive && <ActivityFeedStatus status={activity.feedStatus} />}
      <ActivityFilters
        markets={markets}
        marketId={selectedMarket?.id ?? "all"}
        minimumUsd={minimumUsd}
        onMarketChange={setMarketId}
        onMinimumUsdChange={setMinimumUsd}
      />
      {activity.trades.length === 0 ? (
        <ActivityEmpty />
      ) : visibleTrades.length === 0 ? (
        <ActivityFilteredEmpty />
      ) : (
        visibleTrades.map((trade) => {
          const fingerprint = eventTradeRenderKey(trade);
          const occurrence = (rowKeyOccurrences.get(fingerprint) ?? 0) + 1;
          rowKeyOccurrences.set(fingerprint, occurrence);
          return <ActivityRow key={`${fingerprint}:${occurrence}`} trade={trade} nowMs={nowMs} />;
        })
      )}
      {(activity.trades.length > 0 || activity.hasNextPage) && (
        <ActivityPagination
          hasNextPage={activity.hasNextPage}
          isFetchingNextPage={activity.isFetchingNextPage}
          isError={activity.isNextPageError}
          onLoadNextPage={activity.fetchNextPage}
        />
      )}
    </div>
  );
}

function ActivityFeedStatus({
  status,
}: {
  readonly status: UseEventTradesResult["feedStatus"];
}): ReactElement | null {
  if (status === "recovering") {
    return (
      <p role="status" className="text-muted-foreground text-caption m-0 text-right font-semibold">
        <Trans>Recovering activity…</Trans>
      </p>
    );
  }
  if (status === "delayed") {
    return (
      <p role="status" className="text-warning text-caption m-0 text-right font-semibold">
        <Trans>Activity is delayed.</Trans>
      </p>
    );
  }
  if (status === "degraded") {
    return (
      <p role="status" className="text-muted-foreground text-caption m-0 text-right font-semibold">
        <Trans>Live updates unavailable.</Trans>
      </p>
    );
  }
  return null;
}

function ActivityRow({
  trade,
  nowMs,
}: {
  readonly trade: PredictionEventTrade;
  readonly nowMs: number;
}): ReactElement {
  const { t } = useLingui();
  const display = profileDisplayText(trade.displayName, t`Anon`);
  const shares = formatActivityShares(trade.size);
  const profile = (
    <span className="flex min-w-0 items-center gap-2.5">
      <ActivityAvatar url={trade.avatarUrl} display={display} />
      <span className="text-foreground text-label min-w-0 truncate font-mono font-semibold">
        {display}
      </span>
    </span>
  );

  return (
    <div
      className="border-border grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-2 border-t py-3 first:border-t-0"
      data-testid="prediction-activity-row"
    >
      <div className="flex min-w-0 flex-col gap-1.5">
        {trade.proxyWallet === null ? (
          profile
        ) : (
          <a
            href={`https://polymarket.com/profile/${encodeURIComponent(trade.proxyWallet)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="min-w-0"
          >
            {profile}
          </a>
        )}
        <p className="text-muted-foreground text-label m-0 min-w-0 truncate font-medium">
          {trade.action === "bought" ? <Trans>Bought</Trans> : <Trans>Sold</Trans>}{" "}
          <span className="text-foreground font-semibold">
            <Trans>{shares} shares</Trans>
          </span>{" "}
          <span className="text-foreground font-semibold">{trade.outcome}</span>
        </p>
        <p className="text-muted-foreground text-label m-0 truncate font-medium">
          {trade.marketTitle}
        </p>
      </div>

      <div className="flex shrink-0 flex-col items-end justify-between gap-1.5 text-right font-mono">
        <span className="text-foreground text-label font-bold">
          {formatActivityUsd(trade.usdAmount)}
        </span>
        <span className="text-muted-foreground text-caption font-semibold">
          {formatActivityPrice(trade.price)}
        </span>
        <span className="text-muted-foreground text-caption flex items-center gap-1 font-medium">
          {formatActivityAge(trade.timestamp, nowMs)}
          <a
            href={`https://polygonscan.com/tx/${encodeURIComponent(trade.transactionHash)}`}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={t`View transaction`}
            className="hover:text-foreground"
          >
            <ExternalLink className="size-3" />
          </a>
        </span>
      </div>
    </div>
  );
}

function ActivityAvatar({
  url,
  display,
}: {
  readonly url: string | null;
  readonly display: string;
}): ReactNode {
  const [failed, setFailed] = useState(false);
  if (url === null || failed) {
    return (
      <span
        aria-hidden="true"
        className={cn(
          "text-foreground rounded-container text-caption flex size-7 shrink-0 items-center justify-center font-mono font-extrabold",
          avatarColorClass(display),
        )}
        data-testid="prediction-activity-avatar-fallback"
      >
        {avatarInitial(display)}
      </span>
    );
  }
  return (
    <img
      src={url}
      alt=""
      aria-hidden="true"
      onError={() => setFailed(true)}
      className="rounded-container size-7 shrink-0 object-cover"
      data-testid="prediction-activity-avatar"
    />
  );
}

export function ActivityPanelLoading(): ReactElement {
  const { t } = useLingui();
  return (
    <div
      role="status"
      aria-label={t`Loading activity…`}
      aria-busy="true"
      className="flex flex-col"
      data-testid="prediction-activity-skeleton"
    >
      <span className="sr-only">
        <Trans>Loading activity…</Trans>
      </span>
      <div aria-hidden="true">
        {Array.from({ length: 4 }, (_, index) => (
          <div
            key={index}
            className="border-border flex items-center gap-2.5 border-t py-3 first:border-t-0"
          >
            <Skeleton className="rounded-container size-7 shrink-0" />
            <div className="flex min-w-0 flex-1 flex-col gap-2">
              <Skeleton className="h-3 w-28" />
              <Skeleton className="h-3 w-3/4" />
            </div>
            <Skeleton className="h-3 w-14 shrink-0" />
          </div>
        ))}
      </div>
    </div>
  );
}

function ActivityEmpty(): ReactElement {
  return (
    <p
      className="text-muted-foreground text-label m-0 py-[42px] text-center font-semibold"
      data-testid="prediction-activity-empty"
    >
      <Trans>No activity yet.</Trans>
    </p>
  );
}

function ActivityFilteredEmpty(): ReactElement {
  return (
    <p className="text-muted-foreground text-label m-0 py-[42px] text-center font-semibold">
      <Trans>No activity matches these filters.</Trans>
    </p>
  );
}

function ActivityFailure({ onRetry }: { readonly onRetry: () => void }): ReactElement {
  return (
    <div
      className="flex flex-col items-center gap-2.5 py-[30px]"
      data-testid="prediction-activity-error"
    >
      <p className="text-foreground text-label m-0 font-semibold">
        <Trans>Couldn&apos;t load activity.</Trans>
      </p>
      <Button variant="outline" size="small" onClick={onRetry}>
        <Trans>Retry</Trans>
      </Button>
    </div>
  );
}
