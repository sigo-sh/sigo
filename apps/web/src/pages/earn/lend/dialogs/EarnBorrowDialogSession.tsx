import { useLendingBorrowActions, type BorrowDialogOption } from "@sigla/lending";

import { BorrowDialog } from "./BorrowDialog";

export function EarnBorrowDialogSession({
  selection,
  capability,
  callbacks,
}: {
  readonly selection: {
    readonly options: ReadonlyArray<BorrowDialogOption>;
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
  const actions = useLendingBorrowActions({
    refreshSpotBalances: capability.refreshSpotBalances,
  });

  return (
    <BorrowDialog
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
