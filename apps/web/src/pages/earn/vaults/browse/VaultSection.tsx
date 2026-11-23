import type {
  VaultDiscoveryItem,
  VaultPortfolioRange,
  VaultSortKey,
  VaultSortState,
} from "@sigla/vaults";

import { VaultsTable } from "./VaultsTable";

interface VaultSectionProps {
  readonly title: React.ReactNode;
  readonly rows: readonly VaultDiscoveryItem[];
  readonly range: VaultPortfolioRange;
  readonly sort: VaultSortState;
  readonly onSortChange: (key: VaultSortKey) => void;
  readonly testId: string;
  readonly onOpenVault?: (vault: VaultDiscoveryItem) => void;
}

export function VaultSection({
  title,
  rows,
  range,
  sort,
  onSortChange,
  testId,
  onOpenVault,
}: VaultSectionProps): React.ReactElement {
  const openVaultProps = onOpenVault ? { onOpenVault } : {};

  return (
    <section className="flex flex-col gap-2" data-testid={testId}>
      <h2 className="text-foreground text-body px-0.5 leading-[17px] font-bold tracking-[-0.01em]">
        {title}
      </h2>
      <div className="bg-card rounded-container overflow-x-auto">
        <VaultsTable
          rows={rows}
          range={range}
          sort={sort}
          onSortChange={onSortChange}
          {...openVaultProps}
        />
      </div>
    </section>
  );
}
