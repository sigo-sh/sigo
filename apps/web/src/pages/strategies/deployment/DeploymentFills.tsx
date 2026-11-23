// 部署页活动区的 Trades / Fills 页签（SIGLA-1882，稿 `web-deployment`）：平掉的交易（净盈亏扣费与资金费）与逐笔成交，新的在前、
// 按页拉（「Show more」再拉一页）。实盘列 HL 费与 builder 费分开，模拟列合计费与下单理由。实盘按 HL 实收结算（SIGLA-2054）：
// 回执成交与平仓交易用后端带回的 `settledFill` / `settledTrade`，还没对上实收的手续费标暂记（灰色加 *），IOC 只成交一部分的标
// Partial 并写出下单数量。2026-11-18 策略 UI 评审第 1 批：表头不挂 ⓘ；实盘有暂记费时表下一行脚注说明 *。
import type { ReactNode } from "react";
import { msg, ph } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";

import {
  ACTIVE_MARKET_DATA_DEMAND,
  formatChartDate,
  formatDateTime,
  formatOfficialQuote,
  withThousands,
} from "@sigla/shared-kernel";
import {
  useDeploymentEvents,
  type ClosedTrade,
  type Deployment,
  type Fill,
  type FillSettlement,
  type StrategyOwnerSession,
} from "@sigla/strategy";
import { withTotalFees } from "@sigla/strategy/shell";
import { cn } from "@sigla/uikit";
import { Badge } from "@sigla/uikit/ui/badge";
import { Button } from "@sigla/uikit/ui/button";
import { Skeleton } from "@sigla/uikit/ui/skeleton";

import { pnlTone, signedQuote } from "@/platform/strategy/strategyDisplay";

const TRADE_KINDS = ["trade"] as const;
const FILL_KINDS = ["fill"] as const;

const TRADE_COLS =
  "grid-cols-[112px_56px_minmax(72px,0.8fr)_minmax(150px,1.6fr)_88px_minmax(72px,0.8fr)_minmax(72px,0.8fr)_minmax(88px,1fr)]";
const FILL_COLS =
  "grid-cols-[148px_88px_88px_minmax(80px,1fr)_minmax(72px,0.8fr)_minmax(88px,1fr)_minmax(72px,0.8fr)_minmax(80px,1fr)]";
/** 实盘的数量列放得下「Partial 0.0380 of 0.0410」（稿 `web-deployment` 的 fillCols）。 */
const LIVE_FILL_COLS =
  "grid-cols-[148px_88px_88px_minmax(80px,1fr)_minmax(150px,1.2fr)_minmax(88px,1fr)_minmax(72px,0.8fr)_minmax(80px,1fr)]";

/** 平仓那笔是被什么触发的。 */
const EXIT_BY = {
  market: msg`Signal`,
  limit: msg`Signal`,
  stop: msg`Stop`,
  take_profit: msg`Take profit`,
  trailing_stop: msg`Trailing stop`,
  liquidation: msg`Liquidation`,
  manual: msg({ message: "Manual", context: "fill-source" }),
} as const;

/** 成交的单子类型：实盘市价单是 IOC。 */
const ORDER_KIND = {
  market: msg`Market`,
  limit: msg`Limit`,
  stop: msg`Stop loss`,
  take_profit: msg`Take profit`,
  trailing_stop: msg`Trailing stop`,
  liquidation: msg`Liquidation`,
  manual: msg({ message: "Manual", context: "fill-source" }),
} as const;

function fillAction(fill: Fill) {
  if (fill.action === "open") return fill.side === "buy" ? msg`Open long` : msg`Open short`;
  return fill.side === "sell" ? msg`Close long` : msg`Close short`;
}

/** 实盘成交的一列手续费：还没对上 HL 实收的是暂记数，灰色加 *（稿 `web-deployment` 的 provisional）。 */
function LiveFee({
  value,
  provisional,
  testId,
}: {
  readonly value: string;
  readonly provisional: boolean;
  readonly testId: string;
}) {
  return (
    <span
      role="cell"
      data-testid={testId}
      className={cn("text-right", provisional && "text-muted-foreground")}
    >
      {provisional ? `${formatOfficialQuote(value)}*` : formatOfficialQuote(value)}
    </span>
  );
}

/** 成交数量；IOC 只成交了一部分时标 Partial 并写出下单数量（稿 `web-deployment` 的 partial）。 */
function FillSize({
  size,
  requested,
}: {
  readonly size: string;
  readonly requested: string | null;
}) {
  const { t } = useLingui();
  const filled = withThousands(size);
  const ordered = requested === null ? null : withThousands(requested);
  return (
    <span
      role="cell"
      data-testid="fill-size"
      className="flex items-center justify-end gap-1.5 text-right whitespace-nowrap"
    >
      {ordered === null ? (
        filled
      ) : (
        <>
          <Badge color="orange" data-testid="fill-partial">{t`Partial`}</Badge>
          <Trans>
            {filled} of {ordered}
          </Trans>
        </>
      )}
    </span>
  );
}

/** 一页一页拉事件的通用壳：加载中骨架、空态、表、Show more。 */
function PagedTable({
  label,
  empty,
  loading,
  failed,
  count,
  header,
  minWidth,
  hasMore,
  fetchingMore,
  onMore,
  children,
}: {
  readonly label: string;
  readonly empty: string;
  readonly loading: boolean;
  readonly failed: boolean;
  readonly count: number;
  readonly header: ReactNode;
  readonly minWidth: string;
  readonly hasMore: boolean;
  readonly fetchingMore: boolean;
  readonly onMore: () => void;
  readonly children: ReactNode;
}) {
  const { t } = useLingui();
  if (loading) return <Skeleton className="m-4 h-30" />;
  if (failed && count === 0) {
    return (
      <p className="text-muted-foreground text-body m-0 px-4 py-4">{t`Couldn’t load this list. Please try again in a moment.`}</p>
    );
  }
  if (count === 0) return <p className="text-muted-foreground text-body m-0 px-4 py-4">{empty}</p>;
  return (
    <>
      <div className="overflow-x-auto">
        <div role="table" aria-label={label} className={minWidth}>
          {header}
          {children}
        </div>
      </div>
      {hasMore ? (
        <Button
          variant="ghost"
          className="w-full rounded-none"
          loading={fetchingMore}
          onClick={onMore}
        >
          {t`Show more`}
        </Button>
      ) : null}
    </>
  );
}

export function TradeList({
  session,
  deployment,
}: {
  readonly session: StrategyOwnerSession;
  readonly deployment: Deployment;
}) {
  const { t, i18n } = useLingui();
  const query = useDeploymentEvents(
    session,
    deployment.id,
    { kind: TRADE_KINDS },
    ACTIVE_MARKET_DATA_DEMAND,
  );
  const trades: ClosedTrade[] = [];
  for (const page of query.data?.pages ?? []) {
    for (const event of page.items) if (event.kind === "trade") trades.push(event.trade);
  }
  const tradeRows = withTotalFees(trades, (trade) => trade);
  return (
    <PagedTable
      label={t({ message: "Trades", context: "trade-list" })}
      empty={t`No closed trades yet.`}
      loading={query.isPending}
      failed={query.isError}
      count={trades.length}
      minWidth="min-w-[880px]"
      hasMore={query.hasNextPage}
      fetchingMore={query.isFetchingNextPage}
      onMore={() => void query.fetchNextPage()}
      header={
        <div
          role="row"
          className={cn(
            "text-muted-foreground text-caption grid h-8 items-center gap-3 px-4",
            TRADE_COLS,
          )}
        >
          <span role="columnheader">{t`Closed`}</span>
          <span role="columnheader">{t`Side`}</span>
          <span role="columnheader" className="text-right">{t`Size`}</span>
          <span role="columnheader" className="text-right">{t`Entry → Exit`}</span>
          <span role="columnheader">{t`Exit by`}</span>
          <span role="columnheader" className="text-right">{t`Fees`}</span>
          <span role="columnheader" className="text-right">{t`Funding`}</span>
          <span role="columnheader" className="text-right">{t`Net PnL`}</span>
        </div>
      }
    >
      {tradeRows.map((trade) => (
        <div
          key={`${trade.entryId}-${trade.exitTime}`}
          role="row"
          className={cn(
            "border-hair text-label grid min-h-9 items-center gap-3 border-t px-4 py-1.5",
            TRADE_COLS,
          )}
        >
          <span role="cell">
            {formatChartDate(trade.exitTime, i18n.locale, { withTime: true })}
          </span>
          <span role="cell" className={trade.direction === "long" ? "text-long" : "text-short"}>
            {trade.direction === "long" ? t`Long` : t`Short`}
          </span>
          <span role="cell" className="text-right">
            {withThousands(trade.size)}
          </span>
          <span role="cell" className="text-right">
            {`${formatOfficialQuote(trade.entryPrice)} → ${formatOfficialQuote(trade.exitPrice)}`}
          </span>
          <span role="cell" className="text-muted-foreground truncate">
            {i18n._(EXIT_BY[trade.exitTrigger === "breakout" ? "market" : trade.exitTrigger])}
          </span>
          <span role="cell" className="text-right">
            {formatOfficialQuote(trade.totalFee)}
          </span>
          <span role="cell" className={cn("text-right", pnlTone(trade.funding))}>
            {signedQuote(trade.funding)}
          </span>
          <span role="cell" className={cn("text-right font-medium", pnlTone(trade.netPnl))}>
            {signedQuote(trade.netPnl)}
          </span>
        </div>
      ))}
    </PagedTable>
  );
}

export function FillList({
  session,
  deployment,
}: {
  readonly session: StrategyOwnerSession;
  readonly deployment: Deployment;
}) {
  const { t, i18n } = useLingui();
  const live = deployment.mode === "live";
  const query = useDeploymentEvents(
    session,
    deployment.id,
    { kind: FILL_KINDS },
    ACTIVE_MARKET_DATA_DEMAND,
  );
  const fills: { readonly fill: Fill; readonly settlement: FillSettlement | undefined }[] = [];
  for (const page of query.data?.pages ?? []) {
    for (const event of page.items)
      if (event.kind === "fill") fills.push({ fill: event.fill, settlement: event.settlement });
  }
  const fillRows = withTotalFees(fills, ({ fill }) => fill);
  const orderLabel = (fill: Fill) =>
    live && fill.trigger === "market"
      ? "IOC"
      : i18n._(fill.trigger === "breakout" ? EXIT_BY.stop : ORDER_KIND[fill.trigger]);
  const provisional = live && fills.some(({ settlement }) => settlement?.provisional === true);
  return (
    <>
      <PagedTable
        label={t`Fills`}
        empty={t`No fills yet.`}
        loading={query.isPending}
        failed={query.isError}
        count={fills.length}
        minWidth={live ? "min-w-[980px]" : "min-w-[900px]"}
        hasMore={query.hasNextPage}
        fetchingMore={query.isFetchingNextPage}
        onMore={() => void query.fetchNextPage()}
        header={
          <div
            role="row"
            className={cn(
              "text-muted-foreground text-caption grid h-8 items-center gap-3 px-4",
              live ? LIVE_FILL_COLS : FILL_COLS,
            )}
          >
            <span role="columnheader">{t`Time`}</span>
            <span role="columnheader">{t`Action`}</span>
            <span role="columnheader">
              {live
                ? t({ message: "Order", context: "order-noun" })
                : t({ message: "Trigger", context: "trigger-condition" })}
            </span>
            <span role="columnheader" className="text-right">{t`Price`}</span>
            <span role="columnheader" className="text-right">
              {i18n._(msg({ message: `Size (${ph({ coin: deployment.config.coin })})` }))}
            </span>
            <span role="columnheader" className="text-right">{t`Value`}</span>
            <span role="columnheader" className="text-right">
              {live ? t`Hyperliquid fee` : t`Fee`}
            </span>
            <span role="columnheader" className={live ? "text-right" : undefined}>
              {live ? t`Builder fee` : t`Reason`}
            </span>
          </div>
        }
      >
        {fillRows.map(({ fill, settlement, totalFee }) => (
          <div
            key={`${fill.orderId}-${fill.time}-${fill.action}`}
            role="row"
            data-testid="fill-row"
            className={cn(
              "border-hair text-label grid min-h-9 items-center gap-3 border-t px-4 py-1.5",
              live ? LIVE_FILL_COLS : FILL_COLS,
            )}
          >
            <span role="cell">{formatDateTime(fill.time, i18n.locale)}</span>
            <span role="cell" className={fill.side === "buy" ? "text-long" : "text-short"}>
              {i18n._(fillAction(fill))}
            </span>
            <span role="cell" className="text-muted-foreground">
              {orderLabel(fill)}
            </span>
            <span role="cell" className="text-right">
              {formatOfficialQuote(fill.price)}
            </span>
            <FillSize size={fill.size} requested={settlement?.requestedSize ?? null} />
            <span role="cell" className="text-right">
              {formatOfficialQuote(fill.notional)}
            </span>
            {live ? (
              <>
                <LiveFee
                  value={fill.hlFee}
                  provisional={settlement?.provisional === true}
                  testId="fill-hl-fee"
                />
                <LiveFee
                  value={fill.builderFee}
                  provisional={settlement?.provisional === true}
                  testId="fill-builder-fee"
                />
              </>
            ) : (
              <>
                <span role="cell" className="text-right">
                  {formatOfficialQuote(totalFee)}
                </span>
                <span role="cell" className="text-muted-foreground truncate">
                  {fill.reason ?? "—"}
                </span>
              </>
            )}
          </div>
        ))}
      </PagedTable>
      {provisional ? (
        <p className="text-muted-foreground text-caption m-0 px-4 pb-2.5">{t`* Provisional until Hyperliquid settles the fee.`}</p>
      ) : null}
    </>
  );
}
