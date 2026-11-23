import { app, session, shell, type WebContents } from "electron";

import { isAppUrl, isExternalOpenable } from "./navigation";

function openExternally(url: string): void {
  if (isExternalOpenable(url)) void shell.openExternal(url);
}

function hardenWebContents(contents: WebContents, appOrigin: string): void {
  // App 内只许在自己的 origin 里走；指向外部的普通 <a> 点击改交系统浏览器（ADR-0210 §4）。
  contents.on("will-navigate", (event, url) => {
    if (isAppUrl(url, appOrigin)) return;
    event.preventDefault();
    openExternally(url);
  });
  contents.on("will-redirect", (event, url) => {
    if (!isAppUrl(url, appOrigin)) event.preventDefault();
  });
  // `window.open` / `target="_blank"` 一律不开新窗口（单窗口），外链转系统浏览器。
  contents.setWindowOpenHandler(({ url }) => {
    openExternally(url);
    return { action: "deny" };
  });
  contents.on("will-attach-webview", (event) => event.preventDefault());
}

/**
 * 渲染层能拿到的浏览器权限白名单；其余（摄像头 / 定位 / MIDI / HID…）一律拒。
 * - `clipboard-sanitized-write`：「复制地址」等按钮走 `navigator.clipboard.writeText`。
 * - `fullscreen`：TradingView 图表全屏。
 * 系统通知不走 Web Notification，由 main 进程发（SIGLA-1767）。
 */
const GRANTED_PERMISSIONS = new Set(["clipboard-sanitized-write", "fullscreen"]);

/** 🔴 在 `app.whenReady()` 之前调用，保证第一个 webContents 创建时守卫已就位。 */
export function installSecurityGuards(appOrigin: string): void {
  app.on("web-contents-created", (_event, contents) => hardenWebContents(contents, appOrigin));

  void app.whenReady().then(() => {
    const allowed = (permission: string, requestingUrl: string) =>
      GRANTED_PERMISSIONS.has(permission) && isAppUrl(requestingUrl, appOrigin);
    session.defaultSession.setPermissionRequestHandler((_contents, permission, callback, details) =>
      callback(allowed(permission, details.requestingUrl)),
    );
    session.defaultSession.setPermissionCheckHandler((_contents, permission, requestingOrigin) =>
      allowed(permission, requestingOrigin),
    );
  });
}
