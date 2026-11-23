import { BrowserWindow, ipcMain } from "electron";

import { DESKTOP_WINDOW_CHROME_CHANNELS } from "@sigla/desktop-bridge";

import { isAppUrl } from "./navigation";
import { isColorScheme, titleBarOverlayColors } from "./windowChrome";

/**
 * 渲染层主题变化 → Windows 窗口控制按钮重新配色（ADR-0210 §6）。macOS 红绿灯系统自绘，不处理。
 * 只认本 origin 主 frame 发来的、取值合法的调用；其余静默丢弃（单向 send，无回包可报错）。
 */
export function installWindowChrome(appOrigin: string): void {
  ipcMain.on(DESKTOP_WINDOW_CHROME_CHANNELS.setColorScheme, (event, scheme: unknown) => {
    const frame = event.senderFrame;
    if (!frame || frame.parent !== null || !isAppUrl(frame.url, appOrigin)) return;
    if (!isColorScheme(scheme) || process.platform !== "win32") return;
    BrowserWindow.fromWebContents(event.sender)?.setTitleBarOverlay(titleBarOverlayColors(scheme));
  });
}
