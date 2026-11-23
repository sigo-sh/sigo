import { useLendingSupplyActions, type SupplyDialogGroup } from "@sigla/lending";

import { SupplyDialog } from "./SupplyDialog";

export function EarnSupplyDialogSession({
  selection,
  capability,
  callbacks,
}: {
  readonly selection: {
    readonly groups: ReadonlyArray<SupplyDialogGroup>;
    readonly selectedToken: number;
  };
  readonly capability: {
    readonly refreshSpotBalances: () => Promise<void>;
  };
  readonly callbacks: {
    readonly onSelectToken: (token: number) => void;
    readonly onClose: () => void;
    readonly onSuccess: (ticker: string) => void;
    readonly isCurrentSession: () => boolean;
  };
}) {
  const actions = useLendingSupplyActions({
    refreshSpotBalances: capability.refreshSpotBalances,
  });

  return (
    <SupplyDialog
      open
      selection={selection}
      capability={{
        actions,
        isCurrentSession: callbacks.isCurrentSession,
      }}
      onSelectToken={callbacks.onSelectToken}
      onOpenChange={(open) => {
        if (!open) callbacks.onClose();
      }}
      onSuccess={callbacks.onSuccess}
    />
  );
}
