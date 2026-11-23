import { DESKTOP_BRIDGE_KEY, type DesktopBridge } from "@sigla/desktop-bridge";

import { createDesktopAgentKeyStorageWith } from "@/platform/auth/desktopAgentKeyStorage";
import { desktopConnectAuthPort } from "@/platform/bot/connectAuthWindow";

import type {
  AppUpdates,
  DeepLinks,
  DesktopNodeShell,
  SecurityNotices,
  ShellAdapter,
  SystemNotifications,
  TitleBar,
} from "./shellAdapter";

/**
 * preload 挂的 bridge。只有本适配器读 `window.siglaDesktop`；首次用到时才取，模块求值不碰 `window`
 *（单测 / prerender 也会 import 到这里）。缺了 = 不在桌面壳里跑却装了桌面适配器，响亮失败。
 */
function bridge(): DesktopBridge {
  const installed = (globalThis as { [DESKTOP_BRIDGE_KEY]?: DesktopBridge })[DESKTOP_BRIDGE_KEY];
  if (!installed)
    throw new Error(`Desktop bridge missing: window.${DESKTOP_BRIDGE_KEY} not exposed`);
  return installed;
}

/** 窗口控制按钮跟随明暗主题配色（Windows titleBarOverlay）。 */
const desktopTitleBar: TitleBar = {
  syncColorScheme: (scheme) => bridge().windowChrome.setColorScheme(scheme),
};

/** 系统通知走 main 进程的 Electron `Notification`（窗口失焦才弹、点击回前台由 main 做）。 */
const desktopSystemNotifications: SystemNotifications = {
  show: (notification) => bridge().notifications.show(notification),
  onActivate: (listener) => bridge().notifications.onActivate(listener),
  dismiss: (id) => bridge().notifications.dismiss(id),
  setBadgeCount: (count) => bridge().notifications.setBadgeCount(count),
};

/** 深链由 main 收（macOS `open-url` / Windows argv）、校验白名单后经 bridge 送来。 */
const desktopDeepLinks: DeepLinks = {
  onOpen: (listener) => bridge().deepLinks.onOpen(listener),
};

/** 自动更新由 main 检查、后台下载（electron-updater），下好后经 bridge 交来版本号。 */
const desktopAppUpdates: AppUpdates = {
  onReady: (listener) => bridge().appUpdates.onReady(listener),
  restart: () => bridge().appUpdates.restart(),
  checkNow: () => bridge().appUpdates.checkNow(),
};

/** 防换钥提示：main 在启动前 / 运行中发现 Safe Storage 被动过，经 bridge 交来（ADR-0277 §10）。 */
const desktopSecurityNotices: SecurityNotices = {
  onNotice: (listener) => bridge().securityNotices.onNotice(listener),
  acknowledge: () => bridge().securityNotices.acknowledge(),
  restart: () => bridge().securityNotices.restart(),
};

/** 桌面节点：本机授权在 main，执行器由 main 起；渲染层只交接入码、开关、看状态（规格 §2）。 */
const desktopNode: DesktopNodeShell = {
  status: () => bridge().desktopNode.status(),
  onStatus: (listener) => bridge().desktopNode.onStatus(listener),
  claim: (input) => bridge().desktopNode.claim(input),
  setEnabled: (enabled) => bridge().desktopNode.setEnabled(enabled),
  requestTrust: () => bridge().desktopNode.requestTrust(),
  closeTrust: () => bridge().desktopNode.closeTrust(),
  startApproverPairing: () => bridge().desktopNode.startApproverPairing(),
  removeApprover: (approverId) => bridge().desktopNode.removeApprover(approverId),
  openExtensionInstall: () => bridge().desktopNode.openExtensionInstall(),
  auditLog: {
    list: () => bridge().desktopNode.auditLog.list(),
    exportJsonLines: () => bridge().desktopNode.auditLog.exportJsonLines(),
    clear: () => bridge().desktopNode.auditLog.clear(),
  },
};

/** Electron 桌面壳（`build:desktop`，由 apps/desktop 经 `app://sigla/` 加载）。 */
export const desktopShellAdapter: ShellAdapter = {
  clientAppVersion: () => ({ platform: "desktop", version: bridge().appVersion }),
  pairingClient: "desktop",
  agentKeyStorage: createDesktopAgentKeyStorageWith({
    get: (slot) => bridge().agentKeys.get(slot),
    set: (slot, privateKey) => bridge().agentKeys.set(slot, privateKey),
    delete: (slot) => bridge().agentKeys.delete(slot),
  }),
  titleBar: desktopTitleBar,
  systemNotifications: desktopSystemNotifications,
  deepLinks: desktopDeepLinks,
  appUpdates: desktopAppUpdates,
  securityNotices: desktopSecurityNotices,
  desktopNode,
  connectAuth: desktopConnectAuthPort((listener) => bridge().deepLinks.onConnectReturn(listener)),
};
