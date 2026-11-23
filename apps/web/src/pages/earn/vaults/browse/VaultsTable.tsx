import { Trans, useLingui } from "@lingui/react/macro";

import { useMasterAddress } from "@sigla/account";
import {
  cn,
  DataTable,
  dataTableAriaSort,
  DataTableSortButton,
  EmptyState,
  type DataTableColumn,
} from "@sigla/uikit";
import { useIsMobile } from "@sigla/uikit/hooks/use-mobile";
import { Badge } from "@sigla/uikit/ui/badge";
import type {
  VaultAprTone,
  VaultDiscoveryDisplayRow,
  VaultDiscoveryItem,
  VaultPortfolioRange,
  VaultSortKey,
  VaultSortState,
} from "@sigla/vaults";
import { VAULT_DISCOVERY_OPTIONS, vaultDiscoveryRowsOf } from "@sigla/vaults/shell";

import { VaultSparkline } from "./VaultSparkline";

interface VaultsTableProps {
  readonly rows: readonly VaultDiscoveryItem[];
  readonly range: VaultPortfolioRange;
  readonly sort: VaultSortState;
  readonly onSortChange: (key: VaultSortKey) => void;
  readonly onOpenVault?: (vault: VaultDiscoveryItem) => void;
}

function getAprCellClassName(tone: VaultAprTone): string {
  return cn(
    "font-mono font-semibold tabular-nums",
    tone === "positive" && "text-long",
    tone === "negative" && "text-short",
    tone === "neutral" && "text-muted-foreground",
  );
}

export function VaultsTable({
  rows,
  range,
  sort,
  onSortChange,
  onOpenVault,
}: VaultsTableProps): React.ReactElement {
  const { t } = useLingui();
  const masterAddress = useMasterAddress();
  const isMobile = useIsMobile();
  const { sortKeys } = VAULT_DISCOVERY_OPTIONS;
  const displayRows = vaultDiscoveryRowsOf(rows, range, masterAddress);
  const sortLabels: Record<VaultSortKey, React.ReactNode> = {
    vault: <Trans>Vault</Trans>,
    leader: <Trans>Leader</Trans>,
    apr: <Trans>APR</Trans>,
    tvl: <Trans>TVL</Trans>,
    yourDeposit: <Trans>Your Deposit</Trans>,
    age: <Trans>Age (days)</Trans>,
    snapshot: <Trans>Snapshot</Trans>,
  };
  const sortButton = (key: VaultSortKey, align: "start" | "end" = "start") => (
    <DataTableSortButton
      direction={sort.key === key ? sort.direction : null}
      align={align}
      onClick={() => onSortChange(key)}
    >
      {sortLabels[key]}
    </DataTableSortButton>
  );
  const sortable = (
    key: VaultSortKey,
    cell: DataTableColumn<VaultDiscoveryDisplayRow>["cell"],
    extra: Partial<DataTableColumn<VaultDiscoveryDisplayRow>> = {},
  ): DataTableColumn<VaultDiscoveryDisplayRow> => ({
    id: key,
    header: sortButton(key),
    mobileHeader: sortLabels[key],
    headerProps: { "aria-sort": dataTableAriaSort(sort, key) },
    cell,
    ...extra,
  });
  const columns: DataTableColumn<VaultDiscoveryDisplayRow>[] = [
    sortable(
      "vault",
      (vault) => (
        <div className="flex min-w-0 items-center gap-1.5">
          <div className="text-foreground min-w-0 truncate font-semibold">{vault.name}</div>
          {vault.status === "closed" && (
            <Badge className="shrink-0">
              <Trans>Closed</Trans>
            </Badge>
          )}
        </div>
      ),
      { cardHeader: true, className: "w-[230px]" },
    ),
    sortable(
      "leader",
      (vault) => (
        <span className="text-muted-foreground font-mono">
          {vault.isViewerLeader ? t`You` : vault.text.leader}
        </span>
      ),
      { className: "w-[270px]" },
    ),
    sortable(
      "apr",
      (vault) => <span className={getAprCellClassName(vault.aprTone)}>{vault.text.apr}</span>,
      { className: "w-[110px]" },
    ),
    sortable("tvl", (vault) => <span className="font-mono">{vault.text.tvl}</span>, {
      className: "w-[220px]",
    }),
    sortable(
      "yourDeposit",
      (vault) => (
        <span
          className={cn(
            "font-mono",
            vault.yourDepositUsd === "0" ? "text-muted-foreground" : "text-foreground",
          )}
        >
          {vault.text.yourDeposit}
        </span>
      ),
      { className: "w-[175px]" },
    ),
    sortable(
      "age",
      (vault) => <span className="text-muted-foreground font-mono">{vault.ageDays}</span>,
      { className: "w-[115px]" },
    ),
    sortable(
      "snapshot",
      (vault) => (
        <div className="flex justify-end">
          <VaultSparkline values={vault.snapshotValues} tone={vault.snapshotTone} />
        </div>
      ),
      { className: "w-[112px]" },
    ),
  ];

  return (
    <>
      {isMobile && (
        <div
          role="toolbar"
          aria-label={t`Sort vaults`}
          className="no-scrollbar flex gap-1 overflow-x-auto px-2 py-1"
        >
          {sortKeys.map((key) => (
            <span key={key}>{sortButton(key)}</span>
          ))}
        </div>
      )}
      <DataTable
        data={displayRows}
        columns={columns}
        getRowKey={(vault) => vault.id}
        layout={isMobile ? "card" : "table"}
        cardColumns={2}
        emptyState={
          <EmptyState className="py-5" data-testid="vaults-empty-row">
            <Trans>No vaults</Trans>
          </EmptyState>
        }
        rowClassName={onOpenVault ? "cursor-pointer" : undefined}
        getRowProps={(vault) => ({
          "data-testid": `vault-row-${vault.id}`,
          ...(onOpenVault
            ? {
                role: "link",
                tabIndex: 0,
                onClick: () => onOpenVault(vault),
                onKeyDown: (event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    onOpenVault(vault);
                  }
                },
              }
            : {}),
        })}
      />
    </>
  );
}
