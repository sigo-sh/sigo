import { useLingui } from "@lingui/react/macro";

import type {
  LegacyRewardRow,
  LegacyRewardRowSort,
  LegacyRewardRowSortKey,
} from "@sigla/referrals";
import { formatDateTime, formatOfficialUsd } from "@sigla/shared-kernel";
import {
  DataTable,
  dataTableAriaSort,
  DataTableSortButton,
  EmptyState,
  type DataTableColumn,
} from "@sigla/uikit";

interface LegacyRewardHistoryTableProps {
  readonly rows: readonly LegacyRewardRow[];
  readonly sort: LegacyRewardRowSort;
  readonly onSortChange: (key: LegacyRewardRowSortKey) => void;
  readonly locale: string;
}

export function LegacyRewardHistoryTable({
  rows,
  sort,
  onSortChange,
  locale,
}: LegacyRewardHistoryTableProps): React.ReactElement {
  const { t } = useLingui();
  const labels: Record<LegacyRewardRowSortKey, string> = {
    time: t`Date`,
    yourVolume: t`Your Volume`,
    yourReferralVolume: t`Your Referral Volume`,
    totalRewardsEarned: t`Total Rewards Earned`,
  };
  const sortable = (
    key: LegacyRewardRowSortKey,
    cell: DataTableColumn<LegacyRewardRow>["cell"],
    numeric = true,
  ): DataTableColumn<LegacyRewardRow> => ({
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
    <DataTable<LegacyRewardRow>
      data={rows}
      getRowKey={(row, index) => `${row.timeMs}-${index}`}
      aria-label={t`Legacy Reward History`}
      columns={[
        sortable(
          "time",
          (row) => (
            <span className="text-muted-foreground font-mono">
              {formatDateTime(row.timeMs, locale)}
            </span>
          ),
          false,
        ),
        sortable("yourVolume", (row) => formatOfficialUsd(row.yourVolume)),
        sortable("yourReferralVolume", (row) => formatOfficialUsd(row.yourReferralVolume)),
        sortable("totalRewardsEarned", (row) => formatOfficialUsd(row.totalRewardsEarned)),
      ]}
      emptyState={<EmptyState className="min-h-[200px]">{t`No rewards earned yet`}</EmptyState>}
    />
  );
}
