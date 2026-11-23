import { Trans, useLingui } from "@lingui/react/macro";
import BigNumber from "bignumber.js";

import { useAccountMode, useMasterAddress } from "@sigla/account";
import { unconfirmedWriteText, usesUnifiedBalance } from "@sigla/account/shell";
import { useInternalTransfer, type InternalTransferDirection } from "@sigla/funds";
import { hyperCoreUsdcAvailable } from "@sigla/funds/shell";
import { useAccountSummary } from "@sigla/perps";
import { useRefreshAccountBalances } from "@sigla/portfolio";
import { ACTIVE_MARKET_DATA_DEMAND, isAmbiguousUserSignedWrite } from "@sigla/shared-kernel";
import { useSpotBalanceList } from "@sigla/spot";
import { Button } from "@sigla/uikit/ui/button";
import { Dialog, DialogDescription, DialogHeader, DialogTitle } from "@sigla/uikit/ui/dialog";
import { FlatDialogContent } from "@sigla/uikit/ui/flat";
import { submitToast } from "@sigla/uikit/ui/submit-toast";

import { useHyperliquidAuth, useOpenLoginDialog } from "@/platform/auth";
import {
  useCloseFundingDialog,
  useFundingDialogOpen,
  useInternalTransferDirection,
} from "@/platform/shell/fundingDialogStore";

import { InternalTransferForm } from "./InternalTransferForm";

export function InternalTransferDialogHost() {
  const { t } = useLingui();
  const open = useFundingDialogOpen("internal-transfer");
  const close = useCloseFundingDialog();
  const initialDirection = useInternalTransferDirection();

  return (
    <Dialog open={open} onOpenChange={(next) => !next && close()}>
      <FlatDialogContent>
        <DialogHeader>
          <DialogTitle>{t`Transfer USDC`}</DialogTitle>
          <DialogDescription>{t`Move USDC between your Perps and Spot balances.`}</DialogDescription>
        </DialogHeader>
        {open && <InternalTransferDialogBody onDone={close} initialDirection={initialDirection} />}
      </FlatDialogContent>
    </Dialog>
  );
}

function InternalTransferDialogBody({
  onDone,
  initialDirection,
}: {
  readonly onDone: () => void;
  readonly initialDirection: InternalTransferDirection | null;
}) {
  const { t, i18n } = useLingui();
  const auth = useHyperliquidAuth();
  const openLoginDialog = useOpenLoginDialog();
  const { masterWallet, state } = auth;
  const masterAddress = useMasterAddress();
  const account = useAccountSummary(masterAddress, ACTIVE_MARKET_DATA_DEMAND).data;
  const accountMode = useAccountMode(masterAddress, ACTIVE_MARKET_DATA_DEMAND).data;
  const spotBalances = useSpotBalanceList(masterAddress, ACTIVE_MARKET_DATA_DEMAND).balances;
  const spotUsdcAvailable = hyperCoreUsdcAvailable(spotBalances);
  const refreshAccountBalances = useRefreshAccountBalances(masterAddress);
  const transfer = useInternalTransfer();
  const balances = {
    spotAvailableUsdc: spotUsdcAvailable,
    perpsWithdrawableUsdc: account?.withdrawable ?? new BigNumber(0),
  };
  const isUnauthenticated = state.kind === "SignedOut";
  const isWrongRole = state.kind === "WrongRole";
  const isAuthError = !isUnauthenticated && auth.refreshError !== null;
  const isPreparing =
    !isUnauthenticated &&
    !isWrongRole &&
    !isAuthError &&
    (masterWallet === null || accountMode === undefined);
  const isUnavailable = usesUnifiedBalance(accountMode);

  const handleSubmit = (vars: {
    readonly amountUsdc: string;
    readonly direction: "spot-to-perps" | "perps-to-spot";
  }) => {
    if (
      accountMode === undefined ||
      isUnavailable ||
      transfer.isPending ||
      isAmbiguousUserSignedWrite(transfer.error)
    )
      return;

    void submitToast({
      loading: t`Submitting transfer…`,
      run: () => transfer.mutateAsync({ ...vars, balances }),
      resolve: () => ({ tone: "success", message: t`Transfer submitted` }),
      resolveError: (error) =>
        isAmbiguousUserSignedWrite(error)
          ? unconfirmedWriteText(i18n)
          : error instanceof Error
            ? error.message
            : t`Transfer failed. Please try again.`,
    }).then(async (result) => {
      if (result === undefined) return;
      await refreshAccountBalances();
      onDone();
    });
  };

  if (isUnauthenticated) {
    return (
      <div className="flex flex-col gap-3" data-testid="internal-transfer-unauthenticated">
        <p className="text-muted-foreground text-label leading-4">
          <Trans>Log in first to transfer funds between Perps and Spot.</Trans>
        </p>
        <Button variant="primary" size="large" className="w-full" onClick={() => openLoginDialog()}>
          <Trans>Log In</Trans>
        </Button>
      </div>
    );
  }

  if (isAuthError) {
    return (
      <p className="text-short text-label leading-4" data-testid="internal-transfer-auth-error">
        {auth.refreshError?.message}
      </p>
    );
  }

  if (isWrongRole) {
    return (
      <p className="text-short text-label leading-4" data-testid="internal-transfer-wrong-role">
        <Trans>Switch to your master wallet</Trans>
      </p>
    );
  }

  if (isPreparing) {
    return (
      <p className="text-foreground text-label leading-4" data-testid="internal-transfer-preparing">
        <Trans>Preparing wallet…</Trans>
      </p>
    );
  }

  if (isUnavailable) {
    return (
      <p
        className="text-muted-foreground text-label leading-4"
        data-testid="internal-transfer-unavailable"
      >
        <Trans>Internal transfers are unavailable for unified accounts.</Trans>
      </p>
    );
  }

  return (
    <InternalTransferForm
      balances={balances}
      pending={transfer.isPending}
      error={transfer.error}
      initialDirection={initialDirection}
      onSubmit={handleSubmit}
    />
  );
}
