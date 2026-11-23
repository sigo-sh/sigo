import { useLingui } from "@lingui/react/macro";

import type { ReferralRow, ReferralRowSort, ReferralRowSortKey } from "@sigla/referrals";
import { formatDateTime, formatOfficialUsd } from "@sigla/shared-kernel";
import {
  DataTable,
  dataTableAriaSort,
  DataTableSortButton,
  EmptyState,
  type DataTableColumn,
} from "@sigla/uikit";

import { platformRuntime } from "@/boot/platformRuntime";

interface ReferralsTableProps {
  readonly rows: readonly ReferralRow[];
  readonly sort: ReferralRowSort;
  readonly onSortChange: (key: ReferralRowSortKey) => void;
  readonly locale: string;
}

export function ReferralsTable({
  rows,
  sort,
  onSortChange,
  locale,
}: ReferralsTableProps): React.ReactElement {
  const { t } = useLingui();
  const labels: Record<ReferralRowSortKey, string> = {
    user: t`Address`,
    timeJoined: t`Date Joined`,
    cumVlm: t`Total Volume`,
    feesPaid: t`Fees Paid`,
    yourRewards: t`Your Rewards`,
  };
  const sortable = (
    key: ReferralRowSortKey,
    cell: DataTableColumn<ReferralRow>["cell"],
    extra: Partial<DataTableColumn<ReferralRow>> = {},
  ): DataTableColumn<ReferralRow> => ({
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
    <DataTable<ReferralRow>
      data={rows}
      getRowKey={(row) => row.user}
      aria-label={t`Referrals`}
      columns={[
        sortable(
          "user",
          (row) => (
            <a
              href={platformRuntime.network.getExplorerAddressUrl(row.user)}
              target="_blank"
              rel="noreferrer"
              className="font-mono break-all hover:underline"
            >
              {row.user}
            </a>
          ),
          { className: "whitespace-normal!" },
        ),
        sortable("timeJoined", (row) => (
          <span className="text-muted-foreground font-mono">
            {formatDateTime(row.timeJoinedMs, locale)}
          </span>
        )),
        sortable("cumVlm", (row) => formatOfficialUsd(row.cumVlm), { numeric: true }),
        sortable("feesPaid", (row) => formatOfficialUsd(row.feesPaid), { numeric: true }),
        sortable("yourRewards", (row) => formatOfficialUsd(row.yourRewards), { numeric: true }),
      ]}
      emptyState={<EmptyState className="min-h-[200px]">{t`No referrals yet`}</EmptyState>}
    />
  );
}
