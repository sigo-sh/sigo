import { app, ipcMain, type BrowserWindow } from "electron";

import { DESKTOP_SECURITY_NOTICE_CHANNELS } from "@sigla/desktop-bridge";

import type { AgentKeyVaultGuard } from "./agentKeyVault";
import { isAppUrl } from "./navigation";
import type { SafeStorageGuard } from "./safeStorageGuard";

/**
 * 防换钥的渲染层提示（ADR-0277 §10）：待确认通知存在 guard 状态里（跨重启不丢），渲染层订阅时补投；
 * 运行期金库锁住时当场推一次。IPC 只认当前主窗口、本 origin 主 frame。
 *
 * 返回给金库用的 guard：运行期解密失败经它上报，顺带把 `restart_required` 推给渲染层。
 */
export function installSecurityNotices(
  appOrigin: string,
  guard: SafeStorageGuard,
): { attachWindow: (window: BrowserWindow) => void; vaultGuard: AgentKeyVaultGuard } {
  let current: BrowserWindow | null = null;

  const push = () => {
    const notice = guard.notice();
    if (notice && current && !current.isDestroyed())
      current.webContents.send(DESKTOP_SECURITY_NOTICE_CHANNELS.notice, notice);
  };

  const fromMainFrame = (event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent) => {
    const frame = event.senderFrame;
    if (!current || event.sender !== current.webContents) return false;
    return !!frame && frame.parent === null && isAppUrl(frame.url, appOrigin);
  };
  ipcMain.handle(DESKTOP_SECURITY_NOTICE_CHANNELS.current, (event) =>
    fromMainFrame(event) ? guard.notice() : null,
  );
  ipcMain.on(DESKTOP_SECURITY_NOTICE_CHANNELS.acknowledge, (event) => {
    if (fromMainFrame(event)) guard.acknowledgeNotice();
  });
  ipcMain.on(DESKTOP_SECURITY_NOTICE_CHANNELS.restart, (event) => {
    // 只在金库锁住时允许：重启后由 guard 在 ready 前复位。
    if (!fromMainFrame(event) || !guard.locked()) return;
    app.relaunch();
    app.quit();
  });

  return {
    attachWindow: (window) => {
      current = window;
      window.on("closed", () => {
        if (current === window) current = null;
      });
    },
    vaultGuard: {
      locked: () => guard.locked(),
      keyStored: () => guard.keyStored(),
      reportCipherFailure: (reason) => {
        guard.reportCipherFailure(reason);
        push();
      },
    },
  };
}
