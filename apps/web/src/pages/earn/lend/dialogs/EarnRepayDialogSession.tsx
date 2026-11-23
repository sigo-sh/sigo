import { useLendingRepayActions, type RepayDialogOption } from "@sigla/lending";

import { RepayDialog } from "@/account";

export function EarnRepayDialogSession({
  selection,
  capability,
  callbacks,
}: {
  readonly selection: {
    readonly options: ReadonlyArray<RepayDialogOption>;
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
  const actions = useLendingRepayActions({
    refreshSpotBalances: capability.refreshSpotBalances,
  });

  return (
    <RepayDialog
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
