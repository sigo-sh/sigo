import { useCallback, useState } from "react";
import { Trans } from "@lingui/react/macro";
import { useLocation } from "@tanstack/react-router";

import { Button } from "@sigla/uikit/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@sigla/uikit/ui/dialog";
import { Icon } from "@sigla/uikit/ui/icon";

import arrow3dIcon from "@/assets/icons/arrow-3d.svg";
import { isDeeplinkSupportedPage } from "@/platform/routing/deeplink";

import { useDevice } from "../device/useDevice";

const DIALOG_DISMISSED_KEY = "deeplink_banner_dismissed";

export function DeeplinkDialog() {
  const { isMobile, isH5 } = useDevice();
  const location = useLocation();

  const [dismissed, setDismissed] = useState(() => {
    try {
      return sessionStorage.getItem(DIALOG_DISMISSED_KEY) === "1";
    } catch {
      return false;
    }
  });

  const handleClose = useCallback(() => {
    setDismissed(true);
    try {
      sessionStorage.setItem(DIALOG_DISMISSED_KEY, "1");
    } catch {
      // ignore
    }
  }, []);

  if (dismissed || !isMobile || isH5 || !isDeeplinkSupportedPage(location.pathname)) {
    return null;
  }

  return (
    <Dialog open onOpenChange={(open) => !open && handleClose()}>
      <DialogContent
        close={false}
        draggable={false}
        // eslint-disable-next-line no-restricted-syntax -- 仅移动端浏览器出现的 deeplink 引导卡，居中窄卡形态不属桌面弹窗档位（ADR-0166 例外）
        className="rounded-surface flex w-[420px] max-w-[calc(100vw-40px)] flex-col items-center gap-6 px-5 pt-10 pb-3"
      >
        <DialogTitle className="sr-only">
          <Trans>Deeplink</Trans>
        </DialogTitle>
        <Icon icon={arrow3dIcon} className="size-[100px] shrink-0" />
        <div className="flex w-full flex-col gap-6">
          <DialogDescription className="text-foreground text-body-lg text-left leading-5">
            <Trans>Open in the Sigla App for the best experience!</Trans>
          </DialogDescription>
          <div className="w-full py-2">
            <Button className="rounded-surface h-10 w-full" onClick={handleClose}>
              <Trans context="dialog-action">Close</Trans>
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
