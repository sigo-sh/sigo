import { Trans, useLingui } from "@lingui/react/macro";

import { formatDateTime } from "@sigla/shared-kernel";
import type { RewardSort, RewardSortKey, StakingRewardDisplayRow } from "@sigla/staking";
import { maskBalance } from "@sigla/trade-settings";
import {
  DataTable,
  dataTableAriaSort,
  DataTableSortButton,
  EmptyState,
  type DataTableColumn,
} from "@sigla/uikit";

import { useMaskBalances } from "@/account";

import { MobileSortToolbar } from "./MobileSortToolbar";

interface RewardHistoryTableProps {
  readonly emptyState?: React.ReactNode;
  readonly rows: readonly StakingRewardDisplayRow[];
  readonly sort: RewardSort;
  readonly onSortChange: (key: RewardSortKey) => void;
  readonly locale: string;
}

export function RewardHistoryTable({
  emptyState,
  rows,
  sort,
  onSortChange,
  locale,
}: RewardHistoryTableProps): React.ReactElement {
  const { t } = useLingui();
  const maskBalances = useMaskBalances();
  const labels: Record<RewardSortKey, React.ReactNode> = {
    time: <Trans>Time</Trans>,
    source: <Trans>Source</Trans>,
    amount: <Trans>Amount</Trans>,
  };
  const sortable = (
    key: RewardSortKey,
    cell: DataTableColumn<StakingRewardDisplayRow>["cell"],
    numeric = false,
  ): DataTableColumn<StakingRewardDisplayRow> => ({
    id: key,
    header: (
      <DataTableSortButton
        direction={sort.key === key ? sort.direction : null}
        align={numeric ? "end" : "start"}
        onClick={() => onSortChange(key)}
      >
        {labels[key]}
      </DataTableSortButton>
    ),
    mobileHeader: labels[key],
    headerProps: { "aria-sort": dataTableAriaSort(sort, key) },
    numeric,
    cell,
  });

  return (
    <>
      <MobileSortToolbar
        keys={["time", "source", "amount"]}
        labels={labels}
        sort={sort}
        onSortChange={onSortChange}
        label={t`Sort staking rewards`}
      />
      <DataTable<StakingRewardDisplayRow>
        data={rows}
        getRowKey={(row, index) => `${row.timeMs}-${index}`}
        aria-label={t`Staking reward history`}
        columns={[
          sortable("time", (row) => (
            <span className="text-muted-foreground font-mono">
              {formatDateTime(row.timeMs, locale)}
            </span>
          )),
          sortable("source", (row) =>
            row.source === "delegation" ? <Trans>Staking</Trans> : <Trans>Commission</Trans>,
          ),
          sortable("amount", (row) => maskBalance(row.amountText, maskBalances), true),
        ]}
        emptyState={
          emptyState ?? (
            <EmptyState className="py-10">
              <Trans>No staking rewards yet</Trans>
            </EmptyState>
          )
        }
      />
    </>
  );
}
