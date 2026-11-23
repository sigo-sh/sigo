import { useEffect, useState, useSyncExternalStore } from "react";
import { Trans } from "@lingui/react/macro";

import { Button } from "@sigla/uikit/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@sigla/uikit/ui/dialog";

import { shellAdapter, type AppUpdates } from "@/platform/shell-adapter/shellAdapter";

import { webClientVersionStatus } from "./webClientVersion";

/**
 * 最低客户端版本闸的阻断界面（ADR-0319 §6）：服务端以 426 `CLIENT_VERSION_UNSUPPORTED` 拒了本版本后盖住整个 App。
 * web = 静态提示页（自动刷新已用过一次仍被拒才会到这里），只给「刷新」；桌面 = 更新框：立刻触发一轮检查下载，下好才能「更新并重启」。
 */
/** 压过一切弹窗与 toast：阻断框之上不该再有可操作的东西。 */
const UPDATE_REQUIRED_Z_INDEX = 1000;

export function ClientVersionBlocker() {
  const rejected = useSyncExternalStore(
    webClientVersionStatus.subscribe,
    webClientVersionStatus.snapshot,
    webClientVersionStatus.snapshot,
  );
  if (rejected === null) return null;
  const appUpdates = shellAdapter().appUpdates;
  // uikit Dialog（Radix）：焦点圈在框内、背后的 App 不可交互；不给关闭钮，Esc / 点遮罩都不关（只能刷新 / 更新）。
  return (
    <Dialog open closeOnRouteChange={false}>
      <DialogContent
        data-testid="client-version-blocker"
        role="alertdialog"
        showCloseButton={false}
        draggable={false}
        zIndex={UPDATE_REQUIRED_Z_INDEX}
        size="sm"
        onEscapeKeyDown={(event) => event.preventDefault()}
        onInteractOutside={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle draggable={false}>
            <Trans>Update Required</Trans>
          </DialogTitle>
        </DialogHeader>
        {appUpdates === null ? (
          <WebUpdateRequired />
        ) : (
          <DesktopUpdateRequired updates={appUpdates} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function WebUpdateRequired() {
  return (
    <>
      <DialogDescription>
        <Trans>
          This version of Sigla is no longer supported. Reload the page to get the latest version.
        </Trans>
      </DialogDescription>
      <Button variant="primary" size="large" onClick={() => globalThis.location.reload()}>
        <Trans>Reload Page</Trans>
      </Button>
    </>
  );
}

function DesktopUpdateRequired({ updates }: { readonly updates: AppUpdates }) {
  const [readyVersion, setReadyVersion] = useState<string | null>(null);

  // 订阅 main 的下载完成（订阅即补投已下好的版本），并立刻要求查一轮，不等 4 小时节奏。
  useEffect(() => {
    const unsubscribe = updates.onReady(setReadyVersion);
    updates.checkNow();
    return unsubscribe;
  }, [updates]);

  return (
    <>
      <DialogDescription>
        {readyVersion === null ? (
          <Trans>
            This version of Sigla is no longer supported. Downloading the latest version, this may
            take a minute.
          </Trans>
        ) : (
          <Trans>Version {readyVersion} is ready. Restart Sigla to finish updating.</Trans>
        )}
      </DialogDescription>
      <div className="flex flex-col gap-2">
        <Button
          variant="primary"
          size="large"
          disabled={readyVersion === null}
          onClick={() => updates.restart()}
        >
          <Trans>Update and Restart</Trans>
        </Button>
        {readyVersion === null && (
          <Button size="large" variant="secondary" onClick={() => updates.checkNow()}>
            <Trans>Check Again</Trans>
          </Button>
        )}
      </div>
    </>
  );
}
