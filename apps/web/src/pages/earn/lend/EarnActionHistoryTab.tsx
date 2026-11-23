import { useState, type ReactNode } from "react";
import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Download, ExternalLink } from "lucide-react";

import type { AccountAbstractionMode } from "@sigla/account";
import {
  useEarnActionHistory,
  type EarnActionDisplayRow,
  type EarnActionLocation,
  type EarnActionOperation,
  type LendingTokenMetadata,
} from "@sigla/lending";
import { ACTIVE_MARKET_DATA_DEMAND, formatDateTime, type Address } from "@sigla/shared-kernel";
import { BALANCE_MASK } from "@sigla/trade-settings";
import { cn, DataTable, EmptyState, type DataTableColumn } from "@sigla/uikit";
import { downloadCsv } from "@sigla/uikit/lib/csv";
import { Button } from "@sigla/uikit/ui/button";
import { Pagination } from "@sigla/uikit/ui/pagination";

import { useMaskBalances } from "@/account";
import { platformRuntime } from "@/boot/platformRuntime";

/** 官方 View All 跳独立页；我们 tab 内分页（ADR-0165 §6）。 */
const HISTORY_PAGE_SIZE = 25;

const OPERATION_LABEL: Record<EarnActionOperation, MessageDescriptor> = {
  supply: msg`Supply`,
  withdraw: msg`Withdraw`,
  borrow: msg`Borrow`,
  repay: msg`Repay`,
};

const LOCATION_LABEL: Record<EarnActionLocation, MessageDescriptor> = {
  tradingAccount: msg`Trading Account`,
  spot: msg`Spot`,
  earn: msg`Earn`,
};

interface EarnActionHistoryTabProps {
  readonly address: Address | undefined;
  /** 决定现货侧叫 Trading Account 还是 Spot；未知时不渲染行，避免错标。 */
  readonly accountMode: AccountAbstractionMode | undefined;
  /** Spot token 元数据：行内 token 名取显示名。 */
  readonly tokens: ReadonlyArray<LendingTokenMetadata>;
}

function AccountValueChange({ row }: { readonly row: EarnActionDisplayRow }) {
  const maskBalances = useMaskBalances();
  if (maskBalances) return <span className="tabular-nums">{BALANCE_MASK}</span>;
  return (
    <span
      className={cn(
        "tabular-nums",
        row.accountValueChange.isNegative() ? "text-short" : "text-long",
      )}
    >
      {row.valueChangeText}
    </span>
  );
}

export function EarnActionHistoryTab({ address, accountMode, tokens }: EarnActionHistoryTabProps) {
  const { t, i18n } = useLingui();
  const { actions, rows, csv } = useEarnActionHistory(address, ACTIVE_MARKET_DATA_DEMAND, {
    accountMode,
    tokens,
  });
  const [page, setPage] = useState(1);
  const pageCount = Math.max(1, Math.ceil(rows.length / HISTORY_PAGE_SIZE));
  // 行数变少时页码夹回最后一页。
  const currentPage = Math.min(page, pageCount);
  const pageRows = rows.slice(
    (currentPage - 1) * HISTORY_PAGE_SIZE,
    currentPage * HISTORY_PAGE_SIZE,
  );

  const columns: DataTableColumn<EarnActionDisplayRow>[] = [
    {
      id: "time",
      header: t`Time`,
      cell: (row) => (
        <span className="text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            {formatDateTime(row.time, i18n.locale)}
            <a
              href={platformRuntime.network.getExplorerTxUrl(row.hash)}
              target="_blank"
              rel="noreferrer"
              aria-label={t`View transaction`}
              className="text-long hover:opacity-80"
            >
              <ExternalLink className="size-3.5" aria-hidden="true" />
            </a>
          </span>
        </span>
      ),
    },
    {
      id: "status",
      header: t`Status`,
      cell: (_row) => <Trans>Completed</Trans>,
    },
    {
      id: "action",
      header: t`Action`,
      cell: (row) => i18n._(OPERATION_LABEL[row.operation]),
    },
    {
      id: "source",
      header: t`Source`,
      cell: (row) => i18n._(LOCATION_LABEL[row.source]),
    },
    {
      id: "destination",
      header: t`Destination`,
      cell: (row) => i18n._(LOCATION_LABEL[row.destination]),
    },
    {
      id: "accountvaluechange",
      header: t`Account Value Change`,
      cell: (row) => <AccountValueChange row={row} />,
    },
    {
      // borrowLend 无手续费，官方恒显示 `--`。
      id: "fee",
      header: t`Fee`,
      cell: (_row) => <span className="text-muted-foreground">{"--"}</span>,
    },
  ];

  const loadFailed = actions.isError && rows.length === 0;
  const loading =
    actions.isLoading ||
    (address !== undefined && actions.data !== undefined && accountMode === undefined);
  const body: ReactNode = loadFailed ? (
    <EmptyState
      role="alert"
      className="py-10"
      action={
        <Button
          type="button"
          variant="secondary"
          size="small"
          onClick={() => void actions.refetch()}
        >
          <Trans>Retry</Trans>
        </Button>
      }
    >
      <Trans>Earn action history is unavailable.</Trans>
    </EmptyState>
  ) : loading ? (
    <p className="text-muted-foreground text-body px-4 py-10 text-center">
      <Trans>Loading earn actions…</Trans>
    </p>
  ) : (
    <DataTable
      data={pageRows}
      columns={columns}
      getRowKey={(row) => row.id}
      containerClassName="px-1 md:px-2"
      className="md:min-w-[860px]"
      emptyState={
        <EmptyState className="py-10">
          <Trans>No earn transactions yet</Trans>
        </EmptyState>
      }
    />
  );

  return (
    <section
      data-testid="earn-action-history"
      aria-label={t`Earn Action History`}
      className="border-border bg-card rounded-container flex flex-col gap-2 border py-2"
    >
      <div className="flex justify-end px-3">
        <Button
          type="button"
          variant="secondary"
          size="small"
          leftIcon={<Download className="size-3.5" />}
          disabled={rows.length === 0}
          onClick={() => downloadCsv(csv.build(i18n.locale), csv.fileName)}
        >
          <Trans>Export CSV</Trans>
        </Button>
      </div>
      {body}
      <Pagination
        total={pageCount}
        current={currentPage}
        onPageChange={setPage}
        className="justify-end px-3"
      />
    </section>
  );
}
