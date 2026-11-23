import { useState } from "react";
import { Trans } from "@lingui/react/macro";
import { AlertTriangle } from "lucide-react";

import { useMasterAddress } from "@sigla/account";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { Alert, AlertDescription, AlertTitle } from "@sigla/uikit/ui/alert";
import { Button } from "@sigla/uikit/ui/button";
import { Card, CardHeader, CardTitle } from "@sigla/uikit/ui/card";
import { Skeleton } from "@sigla/uikit/ui/skeleton";
import {
  useVaultDiscovery,
  useVaultFilterPreference,
  useVaultRangePreference,
  useVaultSortPreference,
  type VaultDiscoveryFilter,
  type VaultDiscoveryItem,
  type VaultSortKey,
} from "@sigla/vaults";
import { paginateVaults, VAULT_DISCOVERY_OPTIONS, vaultDiscoveryListOf } from "@sigla/vaults/shell";

import { VaultsControls } from "./VaultsControls";
import { VaultSection } from "./VaultSection";
import { VaultsPagination } from "./VaultsPagination";

function VaultsTabSkeleton(): React.ReactElement {
  return (
    <div data-testid="vaults-loading" className="flex flex-col gap-4">
      <Skeleton className="rounded-container h-[84px] w-full max-w-[300px]" />
      <Skeleton className="rounded-container h-[38px] w-full max-w-[460px]" />
      <Skeleton className="rounded-container h-[240px] w-full" />
      <Skeleton className="rounded-container h-[240px] w-full" />
    </div>
  );
}

interface VaultsTabProps {
  readonly onOpenVault?: (vault: VaultDiscoveryItem) => void;
}

export function VaultsTab({ onOpenVault }: VaultsTabProps): React.ReactElement {
  const masterAddress = useMasterAddress();
  const vaultDiscovery = useVaultDiscovery(masterAddress, ACTIVE_MARKET_DATA_DEMAND);
  const [query, setQuery] = useState("");
  const [range, setRange] = useVaultRangePreference();
  const [activeFilters, , toggleActiveFilter] = useVaultFilterPreference();
  const [sort, , toggleSort] = useVaultSortPreference();
  const { pageSize: defaultPageSize } = VAULT_DISCOVERY_OPTIONS;
  const [pageIndex, setPageIndex] = useState(0);
  const [pageSize, setPageSize] = useState<number>(defaultPageSize);

  function toggleFilter(filter: VaultDiscoveryFilter) {
    toggleActiveFilter(filter);
    setPageIndex(0);
  }

  function changeSort(key: VaultSortKey) {
    toggleSort(key);
    setPageIndex(0);
  }

  const { protocolVaults, userVaults, totalTvlText } = vaultDiscoveryListOf({
    vaults: vaultDiscovery.data,
    viewer: masterAddress,
    searchQuery: query,
    activeFilters,
    sort,
    range,
  });
  const userPage = paginateVaults(userVaults, pageIndex, pageSize);
  const openVaultProps = onOpenVault ? { onOpenVault } : {};
  const isDiscoveryLoading = vaultDiscovery.isLoading;
  const isDiscoveryError = !isDiscoveryLoading && vaultDiscovery.isError;
  const isDiscoverySuccess =
    !isDiscoveryLoading && !isDiscoveryError && vaultDiscovery.data !== undefined;

  return (
    <div data-testid="vaults-tab" className="flex min-w-0 flex-col gap-4">
      {isDiscoveryLoading && <VaultsTabSkeleton />}

      {isDiscoveryError && (
        <Alert variant="destructive">
          <AlertTriangle />
          <AlertTitle>
            <Trans>Vault data unavailable</Trans>
          </AlertTitle>
          <AlertDescription className="flex flex-col items-start gap-3">
            <Trans>Check your connection and try again.</Trans>
            <Button type="button" size="small" onClick={() => void vaultDiscovery.refetch()}>
              <Trans>Retry</Trans>
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {isDiscoverySuccess && (
        <>
          <Card className="bg-card rounded-container h-[84px] w-full max-w-[300px] gap-0 border-0 py-0 shadow-none">
            <CardHeader className="gap-0 px-[18px] py-[14px]">
              <span className="text-muted-foreground text-label leading-4 font-semibold">
                <Trans>Total Value Locked</Trans>
              </span>
              <CardTitle className="text-display mt-1 font-mono leading-[33px] font-bold tracking-[-0.02em] tabular-nums">
                {totalTvlText}
              </CardTitle>
            </CardHeader>
          </Card>

          <VaultsControls
            query={query}
            activeFilters={activeFilters}
            range={range}
            onQueryChange={(nextQuery) => {
              setQuery(nextQuery);
              setPageIndex(0);
            }}
            onToggleFilter={toggleFilter}
            onRangeChange={(nextRange) => {
              setRange(nextRange);
              setPageIndex(0);
            }}
          />

          <VaultSection
            testId="protocol-vaults-section"
            title={<Trans>Protocol Vaults</Trans>}
            rows={protocolVaults}
            range={range}
            sort={sort}
            onSortChange={changeSort}
            {...openVaultProps}
          />
          <VaultSection
            testId="user-vaults-section"
            title={<Trans>User Vaults</Trans>}
            rows={userPage.items}
            range={range}
            sort={sort}
            onSortChange={changeSort}
            {...openVaultProps}
          />

          <VaultsPagination
            page={userPage}
            pageSize={pageSize}
            onPageSizeChange={(nextPageSize) => {
              setPageSize(nextPageSize);
              setPageIndex(0);
            }}
            onPrevious={() => setPageIndex(Math.max(0, userPage.pageIndex - 1))}
            onNext={() => setPageIndex(Math.min(userPage.pageCount - 1, userPage.pageIndex + 1))}
          />
        </>
      )}
    </div>
  );
}
