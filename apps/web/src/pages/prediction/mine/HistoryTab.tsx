/**
 * HistoryTab — 活动流（Load more）。**收全 type**（`DEPOSIT`/`WITHDRAWAL` 除外，属已砍的 Transfers 面）
 * ——这些是用户真金白银发生过的事，**我们没有资格替他隐藏**。
 *
 * 🔴 **稿子那套「缩略图 + 市场名 + outcome + 价格」的行，只有 `TRADE` 套得上**（FINDINGS §4）：
 * `REDEEM`/`MERGE` 无 outcome/price、`REWARD`/`*_REBATE` 连 title 都没有。故按
 * `PredictionActivity.shape`（**「有哪些字段」而非「是哪个 type」**）分派四种行形态——
 * 未取样 / 未来新增的 type 自动落兜底行，**不炸页、也不猜排版**。
 */
import type { ReactElement, ReactNode } from "react";
import { Trans } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";
import { Gift } from "lucide-react";

import { usePredictionActivity, type PredictionActivity } from "@sigla/prediction";
import { formatRatioPercent, withThousands } from "@sigla/shared-kernel";
import { cn } from "@sigla/uikit";
import { Badge } from "@sigla/uikit/ui/badge";
import { Button } from "@sigla/uikit/ui/button";

import { PredThumb } from "../PredThumb";
import { formatUsd, maskable } from "./myPredictionsViewModel";
import { PredictionAccountState, type EmptyKind } from "./PredictionAccountState";
import { TableHeadCell } from "./TableHeadCell";

const GRID = "grid-cols-[120px_minmax(0,1fr)_130px_130px_120px]";

/** type → 展示标签。未知 type **原样显示**（比映射成「Unknown」诚实：那至少还是个线索）。 */
function typeLabel(type: string): string {
  return type
    .split("_")
    .map((word) => word.charAt(0) + word.slice(1).toLowerCase())
    .join(" ");
}

function Cell({
  children,
  className,
}: {
  readonly children: ReactNode;
  readonly className?: string;
}) {
  return (
    <span className={cn("text-foreground text-body text-right font-mono font-semibold", className)}>
      {children}
    </span>
  );
}

/** 缺席列的占位——`—` 意为「这种行本就没有这个量」，不是「加载中」也不是 0。 */
const Absent = () => <span className="text-muted-foreground/60">—</span>;

function ActivityRow({
  activity,
  locale,
  hideBalances,
}: {
  readonly activity: PredictionActivity;
  readonly locale: string;
  readonly hideBalances: boolean;
}): ReactElement {
  const { shape, isCredit } = activity;
  const money = maskable(hideBalances);

  // 金额符号：方向未知（无样本 / 未知 type）→ **不带符号**（猜一个方向是给用户一个确定的谎）。
  const amount = money(
    isCredit === null
      ? formatUsd(activity.usdcSize)
      : `${isCredit ? "+" : "-"}${formatUsd(activity.usdcSize)}`,
  );

  const market =
    shape === "account-credit" ? (
      // 账户级入账**没有市场**（连 title 都没有）⇒ 自己的行形态：中性图标 + type 说明，
      // 不套「缩略图 + 市场名」（那需要一个我们没有的市场）。
      <span className="flex min-w-0 items-center gap-2.5">
        <span className="bg-fill text-muted-foreground rounded-container flex size-7 shrink-0 items-center justify-center">
          <Gift className="size-3.5" />
        </span>
        <span className="text-muted-foreground text-label truncate font-medium">
          <Trans>Account credit</Trans>
        </span>
      </span>
    ) : activity.title ? (
      <span className="flex min-w-0 items-center gap-2.5">
        <PredThumb imageUrl={activity.icon} />
        <span className="flex min-w-0 flex-col">
          <span className="text-foreground text-label truncate font-semibold">
            {activity.title}
          </span>
          {/* `outcome` 只有 TRADE 有；REDEEM/MERGE **无从显示 Yes/No** ⇒ 这行副标题就不渲。
              配色也不从 label 猜（实测含 Over/Under/队名）。 */}
          {activity.outcome && (
            <span className="text-muted-foreground text-caption truncate font-medium">
              {activity.outcome}
            </span>
          )}
        </span>
      </span>
    ) : (
      // 兜底行（无样本 enum / 未知 type 且无 title）：不为没见过的形状写排版。
      <span className="text-muted-foreground text-label truncate font-medium">
        <Trans>No market details</Trans>
      </span>
    );

  return (
    <div className={cn("grid items-center gap-3.5 px-4 py-3", GRID)}>
      <span>
        <Badge variant="secondary">{typeLabel(activity.type)}</Badge>
      </span>

      {/* 可跳详情页的只有拿得到 eventSlug 的行（实测 TRADE 行的 eventSlug 可以是空串）。 */}
      {activity.eventSlug ? (
        <Link
          to="/$locale/prediction/markets/$eventSlug"
          params={{ locale, eventSlug: activity.eventSlug }}
          className="flex min-w-0 items-center"
        >
          {market}
        </Link>
      ) : (
        market
      )}

      {/* Shares：账户级入账没有「份额」这个量。 */}
      {/* Shares **不打码**：ticket 03 的打码范围是金额，份额不是盈亏。 */}
      <Cell>
        {/* eslint-disable-next-line quote-format-gate/no-manual-quote-rounding -- 份额（shares）数量不是 quote 金额；原 toFormat 按 ADR-0168 改走 toFixed + withThousands */}
        {shape === "account-credit" ? <Absent /> : withThousands(activity.size.toFixed(2))}
      </Cell>

      {/* 🔴 Price：**只有 TRADE 有**。REDEEM/MERGE 的线上 `price` 是 0 哨兵，
          entity 已映成 null ⇒ 这里渲 `—` 而非 `$0.00`（后者是编造）。 */}
      <Cell className="text-muted-foreground">
        {activity.price === null ? <Absent /> : `${formatRatioPercent(activity.price, 1)}¢`}
      </Cell>

      <Cell className={cn(isCredit === true && "text-long")}>{amount}</Cell>
    </div>
  );
}

export function HistoryTab({
  account,
  isSignedOut,
  isSessionResolving,
  emptyKind,
  hideBalances,
  locale,
}: {
  readonly account: string | undefined;
  readonly isSignedOut: boolean;
  readonly isSessionResolving: boolean;
  readonly emptyKind: EmptyKind;
  readonly hideBalances: boolean;
  readonly locale: string;
}): ReactElement {
  const {
    activities,
    isLoading,
    isError,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
    refetch,
  } = usePredictionActivity(account);

  return (
    <PredictionAccountState
      isSignedOut={isSignedOut}
      isSessionResolving={isSessionResolving}
      isLoading={isLoading}
      isError={isError}
      error={null}
      isEmpty={activities.length === 0}
      emptyKind={emptyKind}
      emptyTitle={<Trans>No activity</Trans>}
      emptyDescription={
        emptyKind === "own-account" ? (
          <Trans>Your Polymarket account has no activity.</Trans>
        ) : (
          <Trans>This address has no Polymarket activity.</Trans>
        )
      }
      onRetry={refetch}
    >
      <div className="flex flex-col gap-3">
        <div className="bg-card rounded-container overflow-hidden">
          <div className={cn("border-border grid gap-3.5 border-b px-4 py-[11px]", GRID)}>
            <TableHeadCell>
              <Trans>Action</Trans>
            </TableHeadCell>
            <TableHeadCell>
              <Trans context="prediction-market-column">Market</Trans>
            </TableHeadCell>
            <TableHeadCell align="right">
              <Trans>Shares</Trans>
            </TableHeadCell>
            <TableHeadCell align="right">
              <Trans>Price</Trans>
            </TableHeadCell>
            <TableHeadCell align="right">
              <Trans>Amount</Trans>
            </TableHeadCell>
          </div>

          {activities.map((activity, index) => (
            <div
              key={activity.id}
              className={cn(index > 0 && "border-border border-t")}
              data-testid="prediction-activity-row"
            >
              <ActivityRow activity={activity} locale={locale} hideBalances={hideBalances} />
            </div>
          ))}
        </div>

        {/* History 天然无界（实测某 whale 2000 行仅覆盖 ~2.4 小时）⇒ 由用户决定拉多深。 */}
        {hasNextPage && (
          <Button
            type="button"
            variant="secondary"
            className="w-fit self-center"
            loading={isFetchingNextPage}
            onClick={fetchNextPage}
          >
            <Trans>Load more</Trans>
          </Button>
        )}
      </div>
    </PredictionAccountState>
  );
}
