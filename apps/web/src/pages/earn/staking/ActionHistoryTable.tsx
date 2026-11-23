import { Trans, useLingui } from "@lingui/react/macro";

import { formatDateTime } from "@sigla/shared-kernel";
import type {
  ActionSort,
  ActionSortKey,
  StakingAction,
  StakingActionDisplayRow,
} from "@sigla/staking";
import { maskBalance } from "@sigla/trade-settings";
import {
  cn,
  DataTable,
  dataTableAriaSort,
  DataTableSortButton,
  EmptyState,
  type DataTableColumn,
} from "@sigla/uikit";

import { useMaskBalances } from "@/account";

import { MobileSortToolbar } from "./MobileSortToolbar";
import { NO_VALUE } from "./stakingTableView";
import { TransferCountdown } from "./TransferCountdown";

interface ActionHistoryTableProps {
  readonly emptyState?: React.ReactNode;
  readonly rows: readonly StakingActionDisplayRow[];
  readonly sort: ActionSort;
  readonly onSortChange: (key: ActionSortKey) => void;
  readonly locale: string;
}

function ActionLabel({ action }: { action: StakingAction }): React.ReactElement {
  switch (action.kind) {
    case "delegate":
      return <Trans>Stake</Trans>;
    case "undelegate":
      return <Trans>Unstake</Trans>;
    case "deposit":
      return <Trans>Spot to Staking Transfer</Trans>;
    case "withdrawal":
      return action.withdrawalPhase === "initiated" ? (
        <Trans>Staking to Spot Transfer Initiated</Trans>
      ) : (
        <Trans>Staking to Spot Transfer Finalized</Trans>
      );
  }
}

export function ActionHistoryTable({
  emptyState,
  rows,
  sort,
  onSortChange,
  locale,
}: ActionHistoryTableProps): React.ReactElement {
  const { t } = useLingui();
  const maskBalances = useMaskBalances();

  const labels: Record<ActionSortKey, React.ReactNode> = {
    time: <Trans>Time</Trans>,
    action: <Trans>Action</Trans>,
    validator: <Trans>Validator</Trans>,
    amount: <Trans>Amount Change</Trans>,
  };
  const sortable = (
    key: ActionSortKey,
    cell: DataTableColumn<StakingActionDisplayRow>["cell"],
    extra: Partial<DataTableColumn<StakingActionDisplayRow>> = {},
  ): DataTableColumn<StakingActionDisplayRow> => ({
    id: key,
    header: (
      <DataTableSortButton
        direction={sort.key === key ? sort.direction : null}
        align={extra.numeric ? "end" : "start"}
        onClick={() => onSortChange(key)}
      >
        {labels[key]}
      </DataTableSortButton>
    ),
    mobileHeader: labels[key],
    headerProps: { "aria-sort": dataTableAriaSort(sort, key) },
    cell,
    ...extra,
  });

  return (
    <>
      <MobileSortToolbar
        keys={["time", "action", "validator", "amount"]}
        labels={labels}
        sort={sort}
        onSortChange={onSortChange}
        label={t`Sort staking actions`}
      />
      <DataTable<StakingActionDisplayRow>
        data={rows}
        getRowKey={(row) => row.id}
        aria-label={t`Staking action history`}
        columns={[
          sortable("time", (row) => (
            <span className="text-muted-foreground font-mono">
              {formatDateTime(row.timeMs, locale)}
            </span>
          )),
          sortable("action", (row) => <ActionLabel action={row} />),
          sortable(
            "validator",
            (row) => (
              <span className="text-muted-foreground block truncate">{row.validatorText}</span>
            ),
            { className: "max-w-[280px]" },
          ),
          sortable(
            "amount",
            (row) => (
              <span
                className={cn(
                  "font-mono",
                  !maskBalances && row.kind === "deposit" && "text-long",
                  !maskBalances && row.kind === "withdrawal" && "text-short",
                )}
              >
                {maskBalance(row.amountText, maskBalances)}
              </span>
            ),
            { numeric: true },
          ),
          {
            id: "countdown",
            header: <Trans>Transfer Countdown</Trans>,
            cell: (row) =>
              row.completionMs === null ? (
                NO_VALUE
              ) : (
                <TransferCountdown completionMs={row.completionMs} isSettled={row.isSettled} />
              ),
          },
        ]}
        emptyState={
          emptyState ?? (
            <EmptyState className="py-10">
              <Trans>No staking actions yet</Trans>
            </EmptyState>
          )
        }
      />
    </>
  );
}
