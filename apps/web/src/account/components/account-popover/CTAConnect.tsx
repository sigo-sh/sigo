/** SignedOut CTA + 全局扫码登录弹窗（ADR-0207：Web / 桌面唯一登录方式）。 */
import { Trans } from "@lingui/react/macro";

import { FlatButton } from "@sigla/uikit/ui/flat";

import {
  useCloseLoginDialog,
  useCompleteLoginDialog,
  useLoginDialogOpen,
  useOpenLoginDialog,
} from "@/platform/auth/loginDialogStore";

import { PairingLoginDialog } from "../pairing-login/PairingLoginDialog";

export function CTAConnect() {
  const openLoginDialog = useOpenLoginDialog();

  return (
    <div className="flex items-center gap-1">
      <FlatButton
        size="small"
        data-testid="account-popover-connect"
        className="ml-1"
        onClick={() => openLoginDialog()}
      >
        <Trans>Log in</Trans>
      </FlatButton>
    </div>
  );
}

export function LoginDialogHost() {
  const isOpen = useLoginDialogOpen();
  const close = useCloseLoginDialog();
  const complete = useCompleteLoginDialog();

  if (!isOpen) return null;
  return <PairingLoginDialog onClose={close} onConnected={complete} />;
}
