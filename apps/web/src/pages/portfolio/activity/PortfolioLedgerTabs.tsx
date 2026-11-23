// Portfolio 独有的两个活动 tab（Interest / Deposits & Withdrawals）：挂在共用账户活动面板的标准 tab 之后，
// 表格原语与空态 / 加载态 / 分页 / 排序表头 / CSV 导出沿用面板同一套（AccountActivityTable /
// AccountActivityEmptyRows / PanelLoading / usePagedRows / AccountHistoryPager / sortableTableHeader），
// 全量视图不截断（SIGLA-1287，推翻此前各截 100 行的裁决）。
import { useState, type JSX, type ReactNode } from "react";
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { ExternalLink } from "lucide-react";

import type {
  AccountActivityOrdering,
  PortfolioInterestActivityRow,
  PortfolioTransferActivityRow,
} from "@sigla/portfolio";
import { toggleAccountActivityOrdering } from "@sigla/portfolio/shell";
import { maskBalance } from "@sigla/trade-settings";
import { cn, type DataTableColumn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import { FlatButton } from "@sigla/uikit/ui/flat";
import { toast } from "@sigla/uikit/ui/sonner";

import {
  ACCOUNT_ACTIVITY_HISTORY_PAGE_SIZE,
  AccountActivityEmptyRows,
  AccountActivityInset,
  AccountActivityTable,
  AccountHistoryPager,
  downloadHistoryCsv,
  historyCsvFileName,
  PanelLoading,
  sortableTableHeader,
  useMaskBalances,
  usePagedRows,
  type AccountActivityExtraTab,
} from "@/account";

import { toneClassName } from "../styles";
import {
  portfolioInterestCsv,
  portfolioTransfersCsv,
  TRANSFER_ACTION_LABEL,
  TRANSFER_LOCATION_LABEL,
} from "./portfolioLedgerExport";

/** 历史表底部链接（同 `AccountHistoryFooter` 的官方口径：muted、hover 回前景色，无底色无下划线）。 */
const FOOTER_LINK_CLASS =
  "text-muted-foreground hover:text-foreground h-auto p-0 hover:bg-transparent";

/** Time 单列排序：没存过排序 ⇒ 视为当前就是默认降序（数据源本就新→旧）。 */
const DEFAULT_TIME_ORDERING: AccountActivityOrdering = { column: "time", direction: "desc" };

/** 行本就按 `time` 新→旧到达（repository / headless 已排好）；升序只需整体反转，不需要重新比较。 */
function orderedByTime<T>(
  rows: readonly T[],
  ordering: AccountActivityOrdering | null,
): readonly T[] {
  return (ordering ?? DEFAULT_TIME_ORDERING).direction === "asc" ? [...rows].reverse() : rows;
}

interface LedgerState {
  readonly isLoading: boolean;
  readonly isError: boolean;
  readonly onRetry?: (() => void) | undefined;
}

/** 无行时：读失败 / 首屏加载各自提前返回；已加载、确实没有则交回表格（表头照出，空态在表头下）。 */
function LedgerBody({
  rows,
  state,
  testId,
  children,
}: {
  readonly rows: readonly unknown[];
  readonly state: LedgerState;
  readonly testId: string;
  readonly children: ReactNode;
}): ReactNode {
  if (rows.length > 0) return children;
  if (state.isError) {
    return (
      <AccountActivityEmptyRows testId={`${testId}-error`}>
        <span className="inline-flex items-center gap-2">
          <Trans>Unable to load this activity.</Trans>
          {state.onRetry !== undefined && (
            <Button
              type="button"
              variant="link"
              size="small"
              className="text-label h-auto p-0"
              onClick={state.onRetry}
            >
              <Trans>Retry</Trans>
            </Button>
          )}
        </span>
      </AccountActivityEmptyRows>
    );
  }
  if (state.isLoading) return <PanelLoading testId={`${testId}-loading`} />;
  return children;
}

function ledgerEmptyState(testId: string): ReactNode {
  return (
    <AccountActivityEmptyRows testId={`${testId}-empty`}>
      <Trans>No data yet</Trans>
    </AccountActivityEmptyRows>
  );
}

function InterestTable({
  rows,
  state,
}: {
  readonly rows: readonly PortfolioInterestActivityRow[];
  readonly state: LedgerState;
}): JSX.Element {
  // 利息收付是金额：隐私模式打码并去涨跌色。
  const maskBalances = useMaskBalances();
  const { i18n, t } = useLingui();
  const [ordering, setOrdering] = useState<AccountActivityOrdering | null>(null);
  const sorted = orderedByTime(rows, ordering);
  const { rows: pageRows, pager } = usePagedRows(sorted, ACCOUNT_ACTIVITY_HISTORY_PAGE_SIZE);
  const onTimeHeaderClick = (column: string): void =>
    setOrdering(toggleAccountActivityOrdering(ordering, column, DEFAULT_TIME_ORDERING));
  const exportCsv = (): void => {
    downloadHistoryCsv(
      portfolioInterestCsv(sorted, i18n),
      historyCsvFileName("borrow_lend_interest", new Date()),
    );
    toast.success(t`Exported to CSV`);
  };
  const columns: DataTableColumn<PortfolioInterestActivityRow>[] = [
    {
      id: "time",
      ...sortableTableHeader(<Trans>Time</Trans>, "time", ordering, onTimeHeaderClick),
      cell: (row) => row.time,
      cellProps: () => ({ className: "text-muted-foreground" }),
    },
    {
      id: "asset",
      header: <Trans>Asset</Trans>,
      cell: (row) => row.token,
    },
    {
      id: "paid",
      header: <Trans>Paid</Trans>,
      cell: (row) => maskBalance(row.paid, maskBalances),
      cellProps: (row) => ({
        className: cn("tabular-nums", !maskBalances && toneClassName(row.paidTone)),
      }),
    },
    {
      id: "earned",
      header: <Trans>Earned</Trans>,
      cell: (row) => maskBalance(row.earned, maskBalances),
      cellProps: (row) => ({
        className: cn("tabular-nums", !maskBalances && toneClassName(row.earnedTone)),
      }),
    },
  ];
  return (
    <LedgerBody rows={rows} state={state} testId="portfolio-interest">
      <AccountActivityTable
        data={[...pageRows]}
        columns={columns}
        getRowKey={(row) => row.id}
        emptyState={ledgerEmptyState("portfolio-interest")}
        containerClassName="overflow-x-visible"
        className="min-w-[640px]"
      />
      {pager && !state.isError && (
        <AccountHistoryPager pager={pager} testId="portfolio-interest-pager" />
      )}
      {rows.length > 0 && !state.isError && (
        <AccountActivityInset className="flex items-center gap-4 py-2">
          <FlatButton
            variant="ghost"
            size="small"
            className={FOOTER_LINK_CLASS}
            onClick={exportCsv}
          >
            <Trans>Export as CSV</Trans>
          </FlatButton>
        </AccountActivityInset>
      )}
    </LedgerBody>
  );
}

function TransfersTable({
  rows,
  state,
}: {
  readonly rows: readonly PortfolioTransferActivityRow[];
  readonly state: LedgerState;
}): JSX.Element {
  // 充提 / 转账的权益变动与手续费是金额：隐私模式打码并去涨跌色。
  const maskBalances = useMaskBalances();
  const { i18n, t } = useLingui();
  const [ordering, setOrdering] = useState<AccountActivityOrdering | null>(null);
  const sorted = orderedByTime(rows, ordering);
  const { rows: pageRows, pager } = usePagedRows(sorted, ACCOUNT_ACTIVITY_HISTORY_PAGE_SIZE);
  const onTimeHeaderClick = (column: string): void =>
    setOrdering(toggleAccountActivityOrdering(ordering, column, DEFAULT_TIME_ORDERING));
  const exportCsv = (): void => {
    downloadHistoryCsv(
      portfolioTransfersCsv(sorted, i18n),
      historyCsvFileName("deposits_withdrawals", new Date()),
    );
    toast.success(t`Exported to CSV`);
  };
  const columns: DataTableColumn<PortfolioTransferActivityRow>[] = [
    {
      id: "time",
      ...sortableTableHeader(<Trans>Time</Trans>, "time", ordering, onTimeHeaderClick),
      cell: (row) => (
        <span className="inline-flex items-center gap-1">
          {row.time}
          {/* 桥腿目的 / 源链 explorer 外链（SIGLA-1305），与 HL 自身 explorer 链接独立存在。 */}
          {row.bridgeExplorerTxUrl !== null && (
            <a
              href={row.bridgeExplorerTxUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-foreground"
              aria-label={i18n._(msg`View bridge transaction`)}
            >
              <ExternalLink className="size-3" />
            </a>
          )}
        </span>
      ),
      cellProps: () => ({ className: "text-muted-foreground" }),
    },
    {
      id: "status",
      header: <Trans>Status</Trans>,
      cell: (row) => (
        <span
          className={cn(
            "rounded-control inline-flex px-2 py-0.5",
            row.statusTone === "up" ? "bg-long/15 text-long" : "bg-warning/15 text-warning",
          )}
        >
          {row.status}
        </span>
      ),
    },
    {
      id: "action",
      header: <Trans>Action</Trans>,
      cell: (row) => i18n._(TRANSFER_ACTION_LABEL[row.action]),
    },
    {
      id: "source",
      header: <Trans>Source</Trans>,
      cell: (row) => i18n._(TRANSFER_LOCATION_LABEL[row.source]),
    },
    {
      id: "destination",
      header: <Trans>Destination</Trans>,
      cell: (row) => i18n._(TRANSFER_LOCATION_LABEL[row.destination]),
    },
    {
      id: "valueChange",
      header: <Trans>Account Value Change</Trans>,
      cell: (row) => maskBalance(row.valueChange, maskBalances),
      cellProps: (row) => ({
        className: cn("tabular-nums", !maskBalances && toneClassName(row.valueChangeTone)),
      }),
    },
    {
      id: "fee",
      header: <Trans>Fee</Trans>,
      cell: (row) => maskBalance(row.fee, maskBalances),
      cellProps: () => ({ className: "tabular-nums" }),
    },
  ];
  return (
    <LedgerBody rows={rows} state={state} testId="portfolio-transfers">
      <AccountActivityTable
        data={[...pageRows]}
        columns={columns}
        getRowKey={(row) => row.id}
        emptyState={ledgerEmptyState("portfolio-transfers")}
        containerClassName="overflow-x-visible"
        className="min-w-[960px]"
      />
      {pager && !state.isError && (
        <AccountHistoryPager pager={pager} testId="portfolio-transfers-pager" />
      )}
      {rows.length > 0 && !state.isError && (
        <AccountActivityInset className="flex items-center gap-4 py-2">
          <FlatButton
            variant="ghost"
            size="small"
            className={FOOTER_LINK_CLASS}
            onClick={exportCsv}
          >
            <Trans>Export as CSV</Trans>
          </FlatButton>
        </AccountActivityInset>
      )}
    </LedgerBody>
  );
}

/** Portfolio 追加到共用活动面板的两个 tab；value 与 `?tab=` 深链同名。 */
export function portfolioLedgerTabs({
  interest,
  transfers,
  state,
}: {
  readonly interest: readonly PortfolioInterestActivityRow[];
  readonly transfers: readonly PortfolioTransferActivityRow[];
  readonly state: LedgerState;
}): ReadonlyArray<AccountActivityExtraTab> {
  return [
    {
      value: "interest",
      label: <Trans>Interest</Trans>,
      testId: "tab-interest",
      content: <InterestTable rows={interest} state={state} />,
    },
    {
      value: "deposits-withdrawals",
      label: <Trans>Deposits & Withdrawals</Trans>,
      testId: "tab-deposits-withdrawals",
      content: <TransfersTable rows={transfers} state={state} />,
    },
  ];
}
