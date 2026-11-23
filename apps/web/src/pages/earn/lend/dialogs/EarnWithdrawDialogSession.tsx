import { useLendingWithdrawActions, type WithdrawDialogOption } from "@sigla/lending";

import { WithdrawDialog } from "./WithdrawDialog";

export function EarnWithdrawDialogSession({
  selection,
  capability,
  callbacks,
}: {
  readonly selection: {
    readonly options: ReadonlyArray<WithdrawDialogOption>;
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
  const actions = useLendingWithdrawActions({
    refreshSpotBalances: capability.refreshSpotBalances,
  });

  return (
    <WithdrawDialog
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
