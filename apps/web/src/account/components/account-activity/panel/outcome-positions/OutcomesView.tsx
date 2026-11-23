import { useState, type JSX, type ReactNode } from "react";
import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";

import { useTradingWriteEntryAction } from "@sigla/account";
import {
  useOutcomeCloseAllAction,
  useOutcomeCloseRowActions,
  type OutcomeCloseMarketIssue,
  type OutcomePosition,
  type OutcomePositionMarketKey,
} from "@sigla/outcome";
import { outcomePositionsTableOf } from "@sigla/outcome/shell";
import type {
  AccountActivityOutcomesPreferences,
  AccountActivityPreferenceTables,
} from "@sigla/portfolio";
import { formatCapacityQuote } from "@sigla/shared-kernel";
import { maskBalance } from "@sigla/trade-settings";
import { cn } from "@sigla/uikit/lib/utils";
import { Button } from "@sigla/uikit/ui/button";
import { Tooltip } from "@sigla/uikit/ui/tooltip";

import { tradeLink } from "@/platform/routing/appEntry";

import { useMaskBalances } from "../../../../balance-privacy/useMaskBalances";
import { accountActivityTableSorting } from "../../accountActivitySorting";
import {
  AccountActivityHeaderTip,
  AccountActivityTable,
  type AccountActivityColumn,
} from "../../AccountActivityTable";
import { sortableTableHeader } from "../../buildSortableTableHeader";
import { PanelLoading } from "../../PanelLoading";
import { useWriteSurfaceLifecycle } from "../../useWriteSurfaceLifecycle";
import { AccountActivityEmptyRows } from "../AccountActivityEmptyRows";
import { MarketFilter, OutcomeSideFilter } from "../AccountActivityFilters";
import { AccountActivityInset } from "../AccountActivityInset";
import { MISSING_ACCOUNT_ACTIVITY_VALUE as MISSING_VALUE } from "../accountActivityTableFormatting";
import { OutcomeCloseLimitDialog } from "./OutcomeCloseLimitDialog";
import { OutcomeCloseMarketDialog } from "./OutcomeCloseMarketDialog";
import { OutcomeConvertDialog } from "./OutcomeConvertDialog";
import { OutcomesCloseAllDialog } from "./OutcomesCloseAllDialog";
import { sortOutcomePositionRows } from "./sortOutcomePositionRows";
import { useOutcomeCloseReceiptPresenter } from "./useOutcomeCloseReceiptPresenter";

/**
 * 行内 Market 平仓禁用原因（hover 提示）——Record 穷举，内核新增问题码时编译期补齐；
 * belowMinNotional 与 Limit 对话框同一 msgid。
 */
const CLOSE_MARKET_ISSUE_MESSAGES: Record<OutcomeCloseMarketIssue, MessageDescriptor> = {
  nothingAvailable: msg`All shares are reserved by open orders`,
  missingMid: msg`No market price available`,
  belowMinNotional: msg`Order value is below the minimum`,
};

/** Entry / Mark Price：固定 5 位小数（`OutcomeMarket` 的 outcome 精度分支）；无市场实体（fallback 行）不渲染。 */
function formatPositionPrice(row: OutcomePosition, value: OutcomePosition["markPrice"]): string {
  return row.market === null || value === null
    ? MISSING_VALUE
    : row.market.formatPositionPrice(value);
}

/** Yes 绿 / No 红（镜像 OutcomeBrowseCard / OutcomePositionCard 的 side 配色，binarySide 0=long）。 */
function sideToneClass(side: OutcomePosition["side"]): string | undefined {
  if (side === "yes") return "text-long";
  if (side === "no") return "text-short";
  return undefined;
}

/**
 * 当前账户视角专属（行内平仓）：持仓数据与筛选偏好都由宿主（account-activity 共享表）就近持有——
 * tab 计数（badge）要用同一份持仓行 + 同一份筛选结果，宿主自取一次 / 自持一份偏好给两处用，这里
 * 不再自己订阅持仓、不再自己开一份独立的偏好 state、也不再自己重算一遍筛选（宿主已算好
 * `visibleRows` 传入），避免双订阅与两处筛选结果不同步（SIGLA-1452）。
 */
export function OutcomesView({
  positions,
  visibleRows,
  isLoading,
  isError,
  activeMarketKey,
  preferences,
  updateTable,
}: {
  /** 全部已识别持仓（筛选前）：只供 Market 过滤器的候选项列表（要列出全部持有市场，不止当前可见的）。 */
  readonly positions: ReadonlyArray<OutcomePosition>;
  /** 宿主已按 Side / Market 过滤好的行——与 tab 计数同源，这里直接渲染、不二次过滤（SIGLA-1452 code review）。 */
  readonly visibleRows: ReadonlyArray<OutcomePosition>;
  readonly isLoading: boolean;
  readonly isError: boolean;
  /** 当前交易页正在看的市场（同 outcome 两侧或同 question）；非 outcome 交易页 / Portfolio 无此语境传 undefined。 */
  readonly activeMarketKey: OutcomePositionMarketKey | undefined;
  readonly preferences: AccountActivityOutcomesPreferences;
  readonly updateTable: <K extends keyof AccountActivityPreferenceTables>(
    table: K,
    patch: Partial<AccountActivityPreferenceTables[K]>,
  ) => void;
}): JSX.Element {
  const { i18n, t } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const maskBalances = useMaskBalances();
  const entryAction = useTradingWriteEntryAction();
  const { side, market, ordering } = preferences;
  // 宿主没有活跃市场语境时「Active」连选项都不给（镜像 Positions/Orders 等表的 offersActiveMarket
  // 口径）；effectiveMarket 的自愈规则只用来驱动 MarketFilter 的展示态（选中项 / 是否给 Active
  // 选项），真正的过滤已经在宿主算好（SIGLA-1452 code review）。
  const canSelectActiveMarket = activeMarketKey !== undefined;
  // 行内 Market 平仓的计划只认宿主算好的可见行；市场候选项列出全部持有市场（不止当前可见的）。
  const { effectiveMarket, marketOptions, closePlans } = outcomePositionsTableOf({
    positions,
    visibleRows,
    market,
    activeMarketKey,
  });
  const [isConfirming, setIsConfirming] = useState(false);
  // 行内 Market 平仓的确认框只认 token（不冻结整行）：寿命内数据刷新（WS）时对话框文案跟着走最新
  // 一帧，镜像 Close All 对话框每次渲染都重算 closePlans 的同一口径。
  const [confirmingRowToken, setConfirmingRowToken] = useState<number | null>(null);
  // 表头排序：有效排序 = 用户选的 ?? 表默认 Position Value 降序（父票 Implementation Decisions「排序」）。
  const sorting = accountActivityTableSorting("outcomes", ordering, (nextOrdering) =>
    updateTable("outcomes", { ordering: nextOrdering }),
  );
  const header = (label: ReactNode, column: string) =>
    sortableTableHeader(label, column, sorting.ordering, sorting.onOrderingChange);
  const sortedRows = sortOutcomePositionRows(visibleRows, sorting.ordering);
  // 门 × 有没有可平的腿 × in-flight 全在成品写动作里（ADR-0108）。
  const closeAllAction = useOutcomeCloseAllAction({ plans: closePlans });
  // 单 mutation 服务多行：factory 每行各算一次裁决（SIGLA-1453）。
  const closeRowAction = useOutcomeCloseRowActions();
  // 平仓结果是内核回执（ADR-0187），壳只呈现。
  const closeAllPresenter = useOutcomeCloseReceiptPresenter("all", closeAllAction.submissionPhase);
  const closeRowPresenter = useOutcomeCloseReceiptPresenter("row", closeRowAction.submissionPhase);
  const confirmingRow =
    confirmingRowToken === null
      ? null
      : (sortedRows.find((row) => row.token === confirmingRowToken) ?? null);
  // 回执处置（关窗 / 留窗 / verify 锁）与门挡下提示归写确认面生命周期（ADR-0204）。
  const closeAllSurface = useWriteSurfaceLifecycle({
    phase: closeAllAction.submissionPhase,
    close: () => {
      setIsConfirming(false);
    },
    unresolved: closeAllAction.unresolved,
  });
  const closeRowSurface = useWriteSurfaceLifecycle({
    phase: closeRowAction.submissionPhase,
    close: () => {
      setConfirmingRowToken(null);
    },
    ...(confirmingRow === null ? {} : { unresolved: closeRowAction(confirmingRow).unresolved }),
  });

  const columns: AccountActivityColumn<OutcomePosition>[] = [
    {
      id: "market",
      ...header(<Trans>Market</Trans>, "market"),
      cell: (row) =>
        row.tradeSlug === undefined ? (
          <span className={cn("font-medium", sideToneClass(row.side))}>{row.marketLabel}</span>
        ) : (
          <Link
            {...tradeLink(locale, row.tradeSlug)}
            className={cn("font-medium hover:underline", sideToneClass(row.side))}
          >
            {row.marketLabel}
          </Link>
        ),
    },
    {
      id: "size",
      ...header(<Trans context="order-quantity">Size</Trans>, "size"),
      cell: (row) => (
        <>
          {row.size.toString()} {row.sideLabel}
        </>
      ),
      cellProps: (row) => ({ className: sideToneClass(row.side) }),
    },
    {
      id: "availableSize",
      ...header(<Trans>Available Size</Trans>, "availableSize"),
      cell: (row) => row.availableSize.toString(),
    },
    {
      id: "positionValue",
      ...header(<Trans>Position Value</Trans>, "positionValue"),
      cell: (row) =>
        row.positionValue === null || row.market === null
          ? MISSING_VALUE
          : // 向下取整 2 位（官方 outcome 口径，非镜像门 HALF_UP；SIGLA-1449）。
            maskBalance(
              `${formatCapacityQuote(row.positionValue)} ${row.market.quoteToken}`,
              maskBalances,
            ),
    },
    {
      id: "entryPrice",
      ...header(<Trans>Entry Price</Trans>, "entryPrice"),
      cell: (row) => formatPositionPrice(row, row.entryPrice),
    },
    {
      id: "markPrice",
      ...header(<Trans>Mark Price</Trans>, "markPrice"),
      cell: (row) => formatPositionPrice(row, row.markPrice),
    },
    {
      id: "pnl",
      ...header(
        <AccountActivityHeaderTip
          label={<Trans>PNL (ROE %)</Trans>}
          tip={
            <Trans>
              PNL is estimated from mark price. ROE = PNL / entry value; outcome positions carry no
              leverage.
            </Trans>
          }
        />,
        "pnl",
      ),
      cell: (row) => {
        const pnlDisplay = row.pnlDisplay;
        return pnlDisplay === null
          ? MISSING_VALUE
          : maskBalance(`${pnlDisplay.text} ${pnlDisplay.roeText}`, maskBalances);
      },
      cellProps: (row) => ({ className: maskBalances ? undefined : row.pnlDisplay?.className }),
    },
    {
      id: "actions",
      header: (
        <Button
          type="button"
          variant="ghost"
          size="small"
          data-testid="outcomes-close-all"
          disabled={closeAllAction.disabled}
          onClick={() => {
            void entryAction.run().then((outcome) => {
              if (outcome.ran) setIsConfirming(true);
            });
          }}
        >
          <Trans>Close All</Trans>
        </Button>
      ),
      cell: (row) => {
        // fallback 行没有一等市场也没有 side，不可平不可 Convert（父票 story 29，SIGLA-1453/1454）。
        if (row.market === null || row.browseMarket === null || row.side === null) {
          return null;
        }
        const marketAction = closeRowAction(row);
        const marketButton = (
          <Button
            type="button"
            variant="ghost"
            size="small"
            className="text-label h-6 shrink-0 px-2 font-normal"
            data-testid="outcome-position-market-close"
            disabled={marketAction.disabled}
            loading={marketAction.isPending}
            onClick={() => {
              void entryAction.run().then((outcome) => {
                if (outcome.ran) setConfirmingRowToken(row.token);
              });
            }}
          >
            <Trans context="order-type">Market</Trans>
          </Button>
        );
        return (
          <div className="flex items-center justify-end gap-1">
            <OutcomeCloseLimitDialog
              market={row.market}
              outcomeSide={row.side}
              availableSize={row.availableSize}
              marketLabel={row.marketLabel}
              sideLabel={row.sideLabel}
            />
            {marketAction.disabled && row.closeIssue !== null ? (
              // 禁用按钮不派发指针事件，tooltip 挂在外层 span 上。
              <Tooltip
                content={i18n._(CLOSE_MARKET_ISSUE_MESSAGES[row.closeIssue])}
                delayDuration={0}
              >
                <span className="inline-flex">{marketButton}</span>
              </Tooltip>
            ) : (
              marketButton
            )}
            <OutcomeConvertDialog market={row.market} browseMarket={row.browseMarket} />
          </div>
        );
      },
    },
  ];

  if (isLoading && positions.length === 0) {
    return <PanelLoading testId="outcomes-loading" />;
  }

  return (
    <div className="flex flex-col gap-2 py-3">
      <AccountActivityInset className="flex items-center gap-2">
        <OutcomeSideFilter
          testId="outcome-side"
          value={side}
          onChange={(value) => updateTable("outcomes", { side: value })}
        />
        <MarketFilter
          testId="outcome-market"
          label={t`Market`}
          value={effectiveMarket}
          options={marketOptions}
          canSelectActive={canSelectActiveMarket}
          onChange={(value) => updateTable("outcomes", { market: value })}
        />
      </AccountActivityInset>
      <AccountActivityTable
        data={sortedRows}
        columns={columns}
        getRowKey={(row) => row.token}
        getRowProps={(row) => ({ id: `outcome-position-${String(row.token)}` })}
        className="min-w-[990px]"
        emptyState={
          isError ? (
            <AccountActivityEmptyRows testId="outcomes-error">
              <Trans>Unable to load outcomes</Trans>
            </AccountActivityEmptyRows>
          ) : (
            <AccountActivityEmptyRows testId="outcomes-empty">
              <Trans>No outcomes yet</Trans>
            </AccountActivityEmptyRows>
          )
        }
      />
      <OutcomesCloseAllDialog
        open={isConfirming}
        plans={closePlans}
        isPending={closeAllAction.isPending}
        state={closeAllSurface.state}
        onConfirm={() => {
          // 确认框开着期间就绪态可能失效——run() 重验并把失效导向统一说明窗。
          void closeAllSurface.run(closeAllAction, { present: closeAllPresenter.present });
        }}
        onVerified={closeAllSurface.markVerified}
        onOpenChange={(open) => {
          if (open) setIsConfirming(true);
          else closeAllSurface.dismiss();
        }}
      />
      <OutcomeCloseMarketDialog
        open={confirmingRow !== null}
        row={confirmingRow}
        isPending={confirmingRow !== null && closeRowAction(confirmingRow).isPending}
        state={closeRowSurface.state}
        onConfirm={() => {
          if (confirmingRow === null) return;
          // 确认框开着期间就绪态可能失效——run() 重验并把失效导向统一说明窗（镜像 Close All）。
          void closeRowSurface.run(closeRowAction(confirmingRow), {
            present: closeRowPresenter.present,
          });
        }}
        onVerified={closeRowSurface.markVerified}
        onOpenChange={(open) => {
          if (!open) closeRowSurface.dismiss();
        }}
      />
    </div>
  );
}
