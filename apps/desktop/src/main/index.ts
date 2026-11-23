import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

import { app, BrowserWindow, dialog } from "electron";

import { installAgentKeyVault } from "./agentKeyVaultIpc";
import { installAppUpdates } from "./appUpdatesIpc";
import {
  connectionsDoneCode,
  connectionsDoneCodeFromArgv,
  deepLinkRouteFromArgv,
  launchRoute,
  parseDeepLink,
} from "./deepLink";
import { installDeepLinks } from "./deepLinksIpc";
import { installDesktopNode, type DesktopNodeMain } from "./desktop-node/desktopNodeMain";
import { installTray } from "./desktop-node/tray";
import {
  currentLocale,
  hardenedConfirmDebugEnabled,
  hardenedConfirmDebugMenu,
  installHardenedConfirm,
  logTrustGranted,
} from "./hardened-confirm/hardenedConfirmMain";
import { pickInitialLocale } from "./initialLocale";
import { createMainWindow, revealWindow } from "./mainWindow";
import { installAppMenu } from "./menu";
import { installNotifications } from "./notificationsIpc";
import { readRendererCsp, registerAppScheme, serveRendererBundle } from "./protocol";
import { resolveRendererSource } from "./rendererSource";
import { installSecurityGuards } from "./security";
import { installSecurityNotices } from "./securityNoticesIpc";
import { initDesktopMainSentry, scheduleMainSentryProbe } from "./sentry";
import { installSafeStorageGuard, rejectDebugLaunch, securityIncidentLog } from "./shellHardening";
import { installWindowChrome } from "./windowChromeIpc";

// 打包版启动自检（ADR-0265 §4）：带调试开关启动即退出——放在一切装配之前，也不依赖单实例锁
// （「杀掉旧实例带开关重启」防不住）。
if (rejectDebugLaunch()) {
  // 已退出，不装配。
} else if (!app.requestSingleInstanceLock()) {
  // 单窗口 App：第二个实例只负责把已有窗口叫到前台（带着深链则交给首个实例导航），然后退出。
  app.quit();
} else {
  // 错误上报（ADR-0317，SIG-58）：🔴 ready 之前、其余装配之前，装配期的异常也收得到。打包期没给 DSN = 不初始化。
  initDesktopMainSentry({
    dsn: __SIGLA_SENTRY_DSN__,
    network: __SIGLA_NETWORK__,
    isPackaged: app.isPackaged,
    release: __SIGLA_SENTRY_RELEASE__,
  });
  scheduleMainSentryProbe(__SIGLA_SENTRY_PROBE__);
  // 防换钥（ADR-0277 §10）：🔴 ready 之前、任何 safeStorage / cookie 访问之前。
  const safeStorageGuard = installSafeStorageGuard();
  const source = resolveRendererSource();
  // Windows 系统通知按 AppUserModelID 认 App：打包后与安装器快捷方式的 appId 一致；
  // 未打包时快捷方式不存在，用 electron 可执行路径（Electron 文档推荐的开发期写法）。
  if (process.platform === "win32")
    app.setAppUserModelId(app.isPackaged ? __SIGLA_APP_ID__ : process.execPath);
  registerAppScheme();
  installSecurityGuards(source.origin);

  // 深链（ADR-0210 §6）：打包后由安装器注册（electron-builder `protocols`）。开发期要收链接得显式开
  // `SIGLA_DESKTOP_DEV_DEEP_LINKS=1`：登记是系统级的，会顶掉本机已装的同网络 App，故默认不登记。
  const deepLinkScheme = __SIGLA_DEEP_LINK_SCHEME__;
  if (process.defaultApp && process.argv[1] && process.env["SIGLA_DESKTOP_DEV_DEEP_LINKS"] === "1")
    app.setAsDefaultProtocolClient(deepLinkScheme, process.execPath, [resolve(process.argv[1])]);
  const deepLinks = installDeepLinks(source.origin);

  let mainWindow: BrowserWindow | null = null;
  let appUpdates: ReturnType<typeof installAppUpdates> | null = null;
  let securityNotices: ReturnType<typeof installSecurityNotices> | null = null;
  let desktopNode: DesktopNodeMain | null = null;
  // ready 后的装配（协议 / IPC / 菜单）做完才能开窗；之前到的深链（Windows 冷启动在 argv 里，
  // macOS 冷启动经 `open-url` 在 ready 之前送达）先存在 launchDeepLink，留给首次加载。
  let windowBootstrapped = false;
  let launchDeepLink = deepLinkRouteFromArgv(process.argv, deepLinkScheme) ?? undefined;
  const openMainWindow = (deepLinkRoute?: string) => {
    mainWindow = createMainWindow({
      appOrigin: source.origin,
      launchRoute: (lastRoute) =>
        launchRoute({
          lastRoute,
          deepLinkRoute,
          systemLocale: pickInitialLocale(app.getPreferredSystemLanguages()),
        }),
    });
    deepLinks.attachWindow(mainWindow);
    appUpdates?.attachWindow(mainWindow);
    securityNotices?.attachWindow(mainWindow);
    desktopNode?.attachWindow(mainWindow);
    mainWindow.on("closed", () => {
      mainWindow = null;
    });
  };
  // 已有窗口 → 渲染层就地导航；窗口还没建 → 留给首次加载；macOS 关窗后 App 仍在 → 带着链接重开窗口。
  const openDeepLink = (route: string) => {
    if (mainWindow) deepLinks.open(route);
    else if (windowBootstrapped) openMainWindow(route);
    else launchDeepLink = route;
  };

  // 连接授权回跳（ADR-0295 §5 / ADR-0302）：把窗口带到前台、把完成码交给渲染层；macOS 关窗后 App 仍在 → 重开窗口（码丢了，发起端
  // 的对话框也随窗口没了）。冷启动不用管，窗口本来就会开。
  const connectReturn = (code: string | null) => {
    if (mainWindow) {
      revealWindow(mainWindow);
      deepLinks.connectReturn(code);
    } else if (windowBootstrapped) openMainWindow();
  };

  // 🔴 必须在 ready 之前挂上：macOS 冷启动的链接在 ready 之前就送达。
  app.on("open-url", (event, url) => {
    event.preventDefault();
    const connectCode = connectionsDoneCode(url, deepLinkScheme);
    if (connectCode !== false) {
      connectReturn(connectCode);
      return;
    }
    const route = parseDeepLink(url, deepLinkScheme);
    if (route) openDeepLink(route);
  });

  app.on("second-instance", (_event, argv) => {
    const route = deepLinkRouteFromArgv(argv, deepLinkScheme);
    if (route) {
      openDeepLink(route);
      return;
    }
    const connectCode = connectionsDoneCodeFromArgv(argv, deepLinkScheme);
    if (connectCode !== false) connectReturn(connectCode);
    else if (mainWindow) revealWindow(mainWindow);
  });

  // macOS 惯例：关窗不退出，点 Dock 图标重开。
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
  app.on("activate", () => {
    if (app.isReady() && BrowserWindow.getAllWindows().length === 0) openMainWindow();
  });

  void app.whenReady().then(() => {
    if (source.kind === "bundle") {
      if (!existsSync(join(source.root, "index.html"))) {
        dialog.showErrorBox(
          "Sigla: renderer bundle missing",
          `找不到 ${join(source.root, "index.html")}。\n本地开发先跑 pnpm -F web build:desktop。`,
        );
        app.quit();
        return;
      }
      let csp: string;
      try {
        csp = readRendererCsp(source.root);
      } catch (error) {
        dialog.showErrorBox(
          "Sigla: renderer CSP missing",
          `${String(error)}\n产物不完整，重新跑 pnpm -F web build:desktop。`,
        );
        app.quit();
        return;
      }
      serveRendererBundle(source.root, csp);
    }
    securityNotices = installSecurityNotices(source.origin, safeStorageGuard);
    installAgentKeyVault(source.origin, securityNotices.vaultGuard);
    installWindowChrome(source.origin);
    installNotifications(source.origin);
    // 加固确认窗（ADR-0275）：放宽类交互的唯一收尾点；「信任这台电脑」放行后由桌面节点落盘。
    const hardenedConfirm = installHardenedConfirm({
      onTrustGranted: (origin) => {
        logTrustGranted(origin);
        desktopNode?.trustGranted(origin);
      },
      // 拦截信号（读屏 / 远程桌面也会触发，只算拦截）：main 没有 DO 连接，交执行器按零内容遥测上报（SIGLA-2260）。
      onInputRejected: () =>
        desktopNode?.signal({ category: "block", code: "confirm_input_rejected" }),
    });
    // 桌面节点（SIGLA-2248）：执行器 utilityProcess、relay、动作确认、待上报事故；托盘最小版。
    desktopNode = installDesktopNode({
      appOrigin: source.origin,
      hardenedConfirm: () => hardenedConfirm,
      incidents: securityIncidentLog(),
    });
    installTray({
      node: desktopNode,
      locale: currentLocale,
      openWindow: () => {
        if (mainWindow) revealWindow(mainWindow);
        else openMainWindow();
      },
      // 托盘「Recent activity…」：内部常量路由，走深链同一条就地导航（不经白名单解析）。
      openRoute: (route) => {
        if (mainWindow) {
          revealWindow(mainWindow);
          deepLinks.open(route);
        } else openMainWindow(route);
      },
    });
    installAppMenu({
      debugItems: hardenedConfirmDebugEnabled() ? hardenedConfirmDebugMenu(hardenedConfirm) : [],
    });
    appUpdates = installAppUpdates(source.origin);
    windowBootstrapped = true;
    openMainWindow(launchDeepLink);
    launchDeepLink = undefined;
  });
}
