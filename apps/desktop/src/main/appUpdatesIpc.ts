import { app, ipcMain, type BrowserWindow } from "electron";
import { autoUpdater } from "electron-updater";

import { DESKTOP_APP_UPDATE_CHANNELS } from "@sigla/desktop-bridge";

import { APP_UPDATE_CHECK_INTERVAL_MS, createAppUpdates } from "./appUpdates";
import { isAppUrl } from "./navigation";

/**
 * 自动更新（ADR-0210 §7）：electron-updater generic provider，feed = 打包时写进包内的 `app-update.yml`
 *（electron-builder `publish`，按网络分渠道，见 appIdentity.mjs）。后台下载，下好经 IPC 交渲染层提示重启；
 * 不点重启则下次退出时安装（`autoInstallOnAppQuit`），不强制。
 *
 * 只在打包后启用：未打包没有 `app-update.yml`，开发期 / e2e 冒烟不查更新。
 * IPC 只认当前主窗口、本 origin 主 frame 发来的调用。
 */
export function installAppUpdates(appOrigin: string): {
  attachWindow: (window: BrowserWindow) => void;
} {
  let current: BrowserWindow | null = null;
  const updates = createAppUpdates({
    // 检查 + 下载算一轮：下载没完下个间隔不重叠发起。
    check: async () => {
      const result = await autoUpdater.checkForUpdates();
      await result?.downloadPromise;
    },
    notifyReady: (version) => {
      if (current && !current.isDestroyed())
        current.webContents.send(DESKTOP_APP_UPDATE_CHANNELS.ready, version);
    },
    intervalMs: APP_UPDATE_CHECK_INTERVAL_MS,
    onError: (error) => console.warn("[app-update] check failed", error),
  });

  const fromMainFrame = (event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent) => {
    const frame = event.senderFrame;
    if (!current || event.sender !== current.webContents) return false;
    return !!frame && frame.parent === null && isAppUrl(frame.url, appOrigin);
  };
  ipcMain.handle(DESKTOP_APP_UPDATE_CHANNELS.readyVersion, (event) =>
    fromMainFrame(event) ? updates.readyVersion() : null,
  );
  ipcMain.on(DESKTOP_APP_UPDATE_CHANNELS.restart, (event) => {
    if (!fromMainFrame(event) || updates.readyVersion() === null) return;
    // isSilent = false：Windows 显示安装进度；isForceRunAfter = true：装完重新拉起 App。
    autoUpdater.quitAndInstall(false, true);
  });
  // 最低客户端版本闸拒了本版本（ADR-0319 §6）：渲染层要求立刻查一轮，不等 4 小时节奏。未打包没有更新源，忽略。
  ipcMain.on(DESKTOP_APP_UPDATE_CHANNELS.checkNow, (event) => {
    if (!fromMainFrame(event) || !app.isPackaged) return;
    updates.checkNow();
  });

  if (app.isPackaged) {
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.on("update-downloaded", (info) => updates.downloaded(info.version));
    updates.start();
  }

  return {
    attachWindow: (window) => {
      current = window;
      window.on("closed", () => {
        if (current === window) current = null;
      });
    },
  };
}
