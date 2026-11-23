import { useState, type ReactNode } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import type BigNumber from "bignumber.js";
import { Download } from "lucide-react";

import {
  useEarnInterestHistory,
  type EarnInterestDisplayRow,
  type LendingTokenMetadata,
} from "@sigla/lending";
import { ACTIVE_MARKET_DATA_DEMAND, formatDateTime, type Address } from "@sigla/shared-kernel";
import { BALANCE_MASK } from "@sigla/trade-settings";
import { cn, DataTable, EmptyState, type DataTableColumn } from "@sigla/uikit";
import { downloadCsv } from "@sigla/uikit/lib/csv";
import { Button } from "@sigla/uikit/ui/button";
import { Pagination } from "@sigla/uikit/ui/pagination";

import { useMaskBalances } from "@/account";

/** 官方 View All 跳独立页；我们 tab 内分页（ADR-0165 §6）。 */
const INTEREST_PAGE_SIZE = 25;

interface EarnInterestTabProps {
  readonly address: Address | undefined;
  readonly tokens: ReadonlyArray<LendingTokenMetadata>;
}

/** 官方：0 显示 `--`，否则按 token `weiDecimals` 带符号着色；隐私模式打码并去掉涨跌色（ADR-0137 决策 3）。 */
function InterestAmount({ value, text }: { readonly value: BigNumber; readonly text: string }) {
  const maskBalances = useMaskBalances();
  if (value.isZero()) return <span className="text-muted-foreground">{"--"}</span>;
  if (maskBalances) return <span className="tabular-nums">{BALANCE_MASK}</span>;
  return (
    <span className={cn("tabular-nums", value.isNegative() ? "text-short" : "text-long")}>
      {text}
    </span>
  );
}

export function EarnInterestTab({ address, tokens }: EarnInterestTabProps) {
  const { t, i18n } = useLingui();
  const { interest, rows, csv } = useEarnInterestHistory(
    address,
    ACTIVE_MARKET_DATA_DEMAND,
    tokens,
  );
  const [page, setPage] = useState(1);
  const pageCount = Math.max(1, Math.ceil(rows.length / INTEREST_PAGE_SIZE));
  // 轮询后行数变少时页码夹回最后一页。
  const currentPage = Math.min(page, pageCount);
  const pageRows = rows.slice(
    (currentPage - 1) * INTEREST_PAGE_SIZE,
    currentPage * INTEREST_PAGE_SIZE,
  );

  const columns: DataTableColumn<EarnInterestDisplayRow>[] = [
    {
      id: "time",
      header: t`Time`,
      cell: (row) => (
        <span className="text-muted-foreground">{formatDateTime(row.time, i18n.locale)}</span>
      ),
    },
    {
      id: "asse",
      header: t`Asset`,
      cell: (row) => row.asset,
    },
    {
      id: "paid",
      header: t`Paid`,
      cell: (row) => <InterestAmount value={row.paid} text={row.paidText} />,
    },
    {
      id: "earned",
      header: t`Earned`,
      cell: (row) => <InterestAmount value={row.earned} text={row.earnedText} />,
    },
  ];

  const loadFailed = interest.isError && rows.length === 0;
  const body: ReactNode = loadFailed ? (
    <EmptyState
      role="alert"
      className="py-10"
      action={
        <Button
          type="button"
          variant="secondary"
          size="small"
          onClick={() => void interest.refetch()}
        >
          <Trans>Retry</Trans>
        </Button>
      }
    >
      <Trans>Interest history is unavailable.</Trans>
    </EmptyState>
  ) : interest.isLoading ? (
    <p className="text-muted-foreground text-body px-4 py-10 text-center">
      <Trans>Loading interest…</Trans>
    </p>
  ) : (
    <DataTable
      data={pageRows}
      columns={columns}
      getRowKey={(row) => row.id}
      containerClassName="px-1 md:px-2"
      emptyState={
        <EmptyState className="py-10">
          <Trans>No interest yet</Trans>
        </EmptyState>
      }
    />
  );

  return (
    <section
      data-testid="earn-interest"
      aria-label={t`Interest`}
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
