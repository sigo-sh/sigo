import { useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";

import { Alert, AlertDescription } from "@sigla/uikit/ui/alert";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@sigla/uikit/ui/alert-dialog";
import { Button } from "@sigla/uikit/ui/button";

import { accountSecurityMessages } from "../../accountSecurityMessages";

interface DisconnectAndClearAgentProps {
  readonly onDisconnectAndClear: () => Promise<void>;
}

export function DisconnectAndClearAgent({ onDisconnectAndClear }: DisconnectAndClearAgentProps) {
  const { i18n } = useLingui();
  const [isConfirmOpen, setIsConfirmOpen] = useState(false);
  const [isClearing, setIsClearing] = useState(false);
  const [clearError, setClearError] = useState(false);

  const handleConfirmOpenChange = (open: boolean) => {
    setIsConfirmOpen(open);
    if (!open) setClearError(false);
  };

  const handleDisconnectAndClear = async () => {
    setIsClearing(true);
    setClearError(false);
    try {
      await onDisconnectAndClear();
      setIsClearing(false);
      setIsConfirmOpen(false);
    } catch {
      setIsClearing(false);
      setClearError(true);
    }
  };

  return (
    <>
      <Button
        type="button"
        variant="destructive"
        className="mt-4"
        onClick={() => setIsConfirmOpen(true)}
      >
        {i18n._(accountSecurityMessages.disconnectAndClear)}
      </Button>
      <AlertDialog open={isConfirmOpen} onOpenChange={handleConfirmOpenChange}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {i18n._(accountSecurityMessages.disconnectAndClear)}
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="flex flex-col gap-2">
                <p>{i18n._(accountSecurityMessages.clearLocalAgentKey)}</p>
                <p>{i18n._(accountSecurityMessages.reauthorizationRequired)}</p>
                <p>{i18n._(accountSecurityMessages.noOnchainRevoke)}</p>
                <p>{i18n._(accountSecurityMessages.reauthorizationInvalidatesOldKey)}</p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          {clearError && (
            <Alert variant="destructive">
              <AlertDescription>
                <Trans>Could not finish disconnecting and clearing. Please try again.</Trans>
              </AlertDescription>
            </Alert>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isClearing}>
              <Trans>Cancel</Trans>
            </AlertDialogCancel>
            <Button
              type="button"
              variant="destructive"
              loading={isClearing}
              onClick={() => void handleDisconnectAndClear()}
            >
              {i18n._(accountSecurityMessages.disconnectAndClear)}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
