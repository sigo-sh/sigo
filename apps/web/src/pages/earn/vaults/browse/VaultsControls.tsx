import { useLingui } from "@lingui/react/macro";
import { ChevronDown, Search } from "lucide-react";

import { Button } from "@sigla/uikit/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@sigla/uikit/ui/dropdown-menu";
import { Input } from "@sigla/uikit/ui/input";
import type { VaultDiscoveryFilter, VaultPortfolioRange } from "@sigla/vaults";
import { VAULT_DISCOVERY_OPTIONS } from "@sigla/vaults/shell";

interface VaultsControlsProps {
  readonly query: string;
  readonly activeFilters: readonly VaultDiscoveryFilter[];
  readonly range: VaultPortfolioRange;
  readonly onQueryChange: (query: string) => void;
  readonly onToggleFilter: (filter: VaultDiscoveryFilter) => void;
  readonly onRangeChange: (range: VaultPortfolioRange) => void;
}

export function VaultsControls({
  query,
  activeFilters,
  range,
  onQueryChange,
  onToggleFilter,
  onRangeChange,
}: VaultsControlsProps): React.ReactElement {
  const { t } = useLingui();
  const { filters, ranges } = VAULT_DISCOVERY_OPTIONS;
  const activeFilterSet = new Set(activeFilters);
  const labels: Record<VaultDiscoveryFilter, string> = {
    leading: t`Leading`,
    deposited: t`Deposited`,
    others: t`Others`,
    closed: t`Closed`,
  };
  const rangeLabels: Record<VaultPortfolioRange, string> = {
    day: t`24h`,
    week: t`7D`,
    month: t`30D`,
    allTime: t`All-time`,
  };
  const filterSummary =
    activeFilters.length === 0 ? t`None` : activeFilters.map((filter) => labels[filter]).join(", ");

  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <Input
        value={query}
        data-testid="vault-search"
        placeholder={t`Search by vault address, name or leader...`}
        variant="inside"
        leftIcon={<Search />}
        className="bg-card rounded-container text-body h-[38px] min-w-[260px] border-0 px-[13px] sm:w-[460px] sm:flex-none"
        onChange={(event) => onQueryChange(event.target.value)}
      />

      <div className="flex items-center gap-2">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              data-testid="vault-filter-trigger"
              variant="secondary"
              size="regular"
              rightIcon={<ChevronDown />}
              className="bg-card hover:bg-card rounded-container text-label h-[36px] max-w-[150px] px-3 leading-none font-semibold sm:max-w-none"
            >
              <span className="truncate">{filterSummary}</span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuGroup>
              {filters.map((filter) => (
                <DropdownMenuCheckboxItem
                  key={filter}
                  checked={activeFilterSet.has(filter)}
                  onCheckedChange={() => onToggleFilter(filter)}
                >
                  {labels[filter]}
                </DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="secondary"
              size="regular"
              rightIcon={<ChevronDown />}
              className="bg-card hover:bg-card rounded-container text-label h-[36px] px-3 leading-none font-semibold"
              data-testid="vault-range-trigger"
            >
              {rangeLabels[range]}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-32">
            <DropdownMenuGroup>
              {ranges.map((item) => (
                <DropdownMenuItem
                  key={item}
                  selected={item === range}
                  data-testid={`vault-range-${item}`}
                  onClick={() => onRangeChange(item)}
                >
                  {rangeLabels[item]}
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );
}
