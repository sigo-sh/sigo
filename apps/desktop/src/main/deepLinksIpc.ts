import { ipcMain, type BrowserWindow } from "electron";

import { DESKTOP_DEEP_LINK_CHANNELS } from "@sigla/desktop-bridge";

import { DeepLinkInbox } from "./deepLinkInbox";
import { revealWindow } from "./mainWindow";
import { isAppUrl } from "./navigation";

/**
 * 深链投递（ADR-0210 §6）：已校验的 App 内路由经 IPC 交给主窗口渲染层导航（不 reload）。
 * 渲染层订阅时报「ready」，之前到的那条由 `DeepLinkInbox` 暂存补投；退订完 / 整页导航 / 渲染进程崩溃 / 关窗
 * 即作废。「ready」/「unready」只认当前主窗口、本 origin 主 frame 发来的。
 */
export function installDeepLinks(appOrigin: string): {
  attachWindow: (window: BrowserWindow) => void;
  open: (route: string) => void;
  connectReturn: (code: string | null) => void;
} {
  let current: BrowserWindow | null = null;
  const inbox = new DeepLinkInbox((route) => {
    if (current && !current.isDestroyed())
      current.webContents.send(DESKTOP_DEEP_LINK_CHANNELS.open, route);
  });

  const fromMainFrame = (event: Electron.IpcMainEvent) => {
    const frame = event.senderFrame;
    if (!current || event.sender !== current.webContents) return false;
    return !!frame && frame.parent === null && isAppUrl(frame.url, appOrigin);
  };
  ipcMain.on(DESKTOP_DEEP_LINK_CHANNELS.ready, (event) => {
    if (fromMainFrame(event)) inbox.rendererReady();
  });
  ipcMain.on(DESKTOP_DEEP_LINK_CHANNELS.unready, (event) => {
    if (fromMainFrame(event)) inbox.rendererReset();
  });

  return {
    attachWindow: (window) => {
      current = window;
      inbox.rendererReset();
      window.webContents.on("did-start-navigation", (details) => {
        if (details.isMainFrame && !details.isSameDocument) inbox.rendererReset();
      });
      window.webContents.on("render-process-gone", () => inbox.rendererReset());
      window.on("closed", () => {
        if (current === window) current = null;
        inbox.rendererReset();
      });
    },
    open: (route) => {
      if (current && !current.isDestroyed()) revealWindow(current);
      inbox.open(route);
    },
    // 连接授权回跳（ADR-0302）：只投当前主窗口；渲染层没在听就丢，不暂存（发起端靠聚焦再查草稿兜底）。
    connectReturn: (code) => {
      if (current && !current.isDestroyed()) {
        current.webContents.send(DESKTOP_DEEP_LINK_CHANNELS.connectReturn, code);
      }
    },
  };
}
