import { Trans, useLingui } from "@lingui/react/macro";

import type { StakingValidatorDisplayRow, ValidatorSort, ValidatorSortKey } from "@sigla/staking";
import { maskBalance } from "@sigla/trade-settings";
import {
  cn,
  DataTable,
  dataTableAriaSort,
  DataTableSortButton,
  EmptyState,
  type DataTableColumn,
} from "@sigla/uikit";
import { Badge } from "@sigla/uikit/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@sigla/uikit/ui/tooltip";

import { useMaskBalances } from "@/account";

import { MobileSortToolbar } from "./MobileSortToolbar";

const DESCRIPTION_CLAMP = 30;

interface ValidatorTableProps {
  readonly emptyState?: React.ReactNode;
  readonly rows: readonly StakingValidatorDisplayRow[];
  readonly sort: ValidatorSort;
  readonly onSortChange: (key: ValidatorSortKey) => void;
  readonly showYourStake: boolean;
  readonly onSelectValidator?: ((address: string) => void) | undefined;
}

function StatusBadge({ row }: { row: StakingValidatorDisplayRow }): React.ReactElement {
  switch (row.status) {
    case "inactive":
      return (
        <Badge variant="outline">
          <Trans>Inactive</Trans>
        </Badge>
      );
    case "offline":
      return (
        <Badge variant="outline" color="red">
          <Trans>Offline</Trans>
        </Badge>
      );
    case "active":
      return (
        <Badge variant="outline" color="green">
          <Trans>Active</Trans>
        </Badge>
      );
  }
}

export function ValidatorTable({
  emptyState,
  rows,
  sort,
  onSortChange,
  showYourStake,
  onSelectValidator,
}: ValidatorTableProps): React.ReactElement {
  const { t } = useLingui();
  const maskBalances = useMaskBalances();

  const labels: Record<ValidatorSortKey, React.ReactNode> = {
    name: <Trans>Name</Trans>,
    description: <Trans>Description</Trans>,
    stake: <Trans>Stake</Trans>,
    yourStake: <Trans>Your Stake</Trans>,
    uptime: <Trans context="validator-uptime">Uptime</Trans>,
    apr: (
      <Tooltip>
        <TooltipTrigger asChild>
          <span className="cursor-help underline decoration-dotted underline-offset-2">
            <Trans>Est. APR</Trans>
          </span>
        </TooltipTrigger>
        <TooltipContent className="max-w-[320px]">
          <Trans>
            Each validator&apos;s estimated APR is (estimated global APR assuming no commission or
            downtime) * (1-commission) * (uptime over time period).
          </Trans>
        </TooltipContent>
      </Tooltip>
    ),
    status: <Trans>Status</Trans>,
    commission: <Trans>Commission</Trans>,
  };

  const sortable = (
    key: ValidatorSortKey,
    cell: DataTableColumn<StakingValidatorDisplayRow>["cell"],
    extra: Partial<DataTableColumn<StakingValidatorDisplayRow>> = {},
  ): DataTableColumn<StakingValidatorDisplayRow> => ({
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
    // 卡片标签取纯文本；apr 的 Tooltip 表头只在桌面表头出现
    mobileHeader: key === "apr" ? t`Est. APR` : labels[key],
    headerProps: { "aria-sort": dataTableAriaSort(sort, key) },
    cell,
    ...extra,
  });

  const yourStakeColumn = sortable(
    "yourStake",
    (row) => (
      <span className={cn("font-mono", row.yourStakeHype === null && "text-muted-foreground")}>
        {row.yourStakeHype === null
          ? row.text.yourStake
          : maskBalance(row.text.yourStake, maskBalances)}
      </span>
    ),
    { numeric: true },
  );

  const columns: DataTableColumn<StakingValidatorDisplayRow>[] = [
    sortable(
      "name",
      (row) => <span className="text-foreground font-semibold">{row.validator.name}</span>,
      { cardHeader: true },
    ),
    sortable(
      "description",
      (row) => {
        const { description } = row.validator;
        const clamped = description.length > DESCRIPTION_CLAMP;
        const shown = clamped ? `${description.slice(0, DESCRIPTION_CLAMP)}…` : description;
        return (
          <span className="text-muted-foreground">
            {clamped ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="cursor-help">{shown}</span>
                </TooltipTrigger>
                <TooltipContent className="max-w-[320px]">{description}</TooltipContent>
              </Tooltip>
            ) : (
              shown
            )}
          </span>
        );
      },
      { className: "max-w-[220px]" },
    ),
    sortable("stake", (row) => <span className="font-mono">{row.text.stake}</span>, {
      numeric: true,
    }),
    ...(showYourStake ? [yourStakeColumn] : []),
    sortable(
      "uptime",
      (row) => (
        <span className={cn("font-mono", row.uptimePct === null && "text-muted-foreground")}>
          {row.text.uptime}
        </span>
      ),
      { numeric: true },
    ),
    sortable(
      "apr",
      (row) => (
        <span
          className={cn(
            "font-mono font-semibold",
            row.aprPct === null ? "text-muted-foreground" : "text-long",
          )}
        >
          {row.text.apr}
        </span>
      ),
      { numeric: true },
    ),
    sortable("status", (row) => <StatusBadge row={row} />),
    sortable(
      "commission",
      (row) => <span className="text-muted-foreground font-mono">{row.text.commission}</span>,
      { numeric: true },
    ),
  ];

  return (
    <>
      <MobileSortToolbar
        keys={[
          "name",
          "description",
          "stake",
          ...(showYourStake ? ["yourStake" as const] : []),
          "uptime",
          "apr",
          "status",
          "commission",
        ]}
        labels={labels}
        sort={sort}
        onSortChange={onSortChange}
        label={t`Sort validators`}
      />
      <DataTable<StakingValidatorDisplayRow>
        data={rows}
        columns={columns}
        getRowKey={(row) => row.validator.address}
        aria-label={t`Validator performance`}
        getRowProps={(row) =>
          onSelectValidator
            ? {
                className: "cursor-pointer",
                onClick: () => onSelectValidator(row.validator.address),
              }
            : {}
        }
        emptyState={
          emptyState ?? (
            <EmptyState className="py-10">
              <Trans>No validators found</Trans>
            </EmptyState>
          )
        }
      />
    </>
  );
}
