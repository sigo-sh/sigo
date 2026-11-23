import { join } from "node:path";

import { app, BrowserWindow, screen } from "electron";

import { APP_VERSION_ARG } from "../shared/launchArgs";
import { appRouteOf } from "./navigation";
import { MIN_WINDOW_SIZE, restoreBounds, type ShellState } from "./shellState";
import { loadShellState, saveShellState } from "./shellStateStore";
import { INITIAL_COLOR_SCHEME, titleBarWindowOptions } from "./windowChrome";

const DEFAULT_SIZE = { width: 1440, height: 900 } as const;

/** 把窗口叫回前台：最小化的先还原，藏起的先显示（通知点击 / 深链 / 第二实例共用）。 */
export function revealWindow(window: BrowserWindow): void {
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

/**
 * 单窗口（ADR-0210 §6）：恢复上次尺寸 / 位置 / 最大化与路由，关闭时写回。
 * `launchRoute` 拿记住的上次路由（首启为 `undefined`）定首次加载的路由——深链、首启落点由调用方决定。
 */
export function createMainWindow(options: {
  appOrigin: string;
  launchRoute: (lastRoute: string | undefined) => string;
}): BrowserWindow {
  const saved = loadShellState();
  const bounds = saved.window
    ? restoreBounds(
        saved.window.bounds,
        screen.getAllDisplays().map((display) => display.workArea),
      )
    : undefined;

  const window = new BrowserWindow({
    ...(bounds ?? DEFAULT_SIZE),
    minWidth: MIN_WINDOW_SIZE.width,
    minHeight: MIN_WINDOW_SIZE.height,
    ...titleBarWindowOptions(process.platform, INITIAL_COLOR_SCHEME),
    show: false,
    webPreferences: {
      preload: join(import.meta.dirname, "../preload/index.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      additionalArguments: [`${APP_VERSION_ARG}${app.getVersion()}`],
    },
  });

  let lastRoute = saved.lastRoute;
  const rememberRoute = (url: string) => {
    lastRoute = appRouteOf(url, options.appOrigin) ?? lastRoute;
  };
  window.webContents.on("did-navigate", (_event, url) => rememberRoute(url));
  window.webContents.on("did-navigate-in-page", (_event, url, isMainFrame) => {
    if (isMainFrame) rememberRoute(url);
  });

  window.on("close", () => {
    const state: ShellState = {
      window: { bounds: window.getNormalBounds(), isMaximized: window.isMaximized() },
    };
    if (lastRoute) state.lastRoute = lastRoute;
    saveShellState(state);
  });

  window.once("ready-to-show", () => {
    if (saved.window?.isMaximized) window.maximize();
    window.show();
  });

  void window.loadURL(`${options.appOrigin}${options.launchRoute(saved.lastRoute)}`);
  return window;
}
