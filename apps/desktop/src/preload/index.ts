import { contextBridge, ipcRenderer } from "electron";

import {
  DESKTOP_AGENT_KEY_CHANNELS,
  DESKTOP_APP_UPDATE_CHANNELS,
  DESKTOP_BRIDGE_KEY,
  DESKTOP_DEEP_LINK_CHANNELS,
  DESKTOP_NODE_CHANNELS,
  DESKTOP_NOTIFICATION_CHANNELS,
  DESKTOP_SECURITY_NOTICE_CHANNELS,
  DESKTOP_WINDOW_CHROME_CHANNELS,
  type DesktopApproverPairingResult,
  type DesktopAuditEntry,
  type DesktopBridge,
  type DesktopNodeClaimResult,
  type DesktopNodeStatus,
  type DesktopPlatform,
  type DesktopSecurityNotice,
} from "@sigla/desktop-bridge";

import { APP_VERSION_ARG } from "../shared/launchArgs";

// sandbox preload：只有 `electron` 的渲染侧子集与受限 `process`，不能 require 本地模块（构建时已内联）。
// 🔒 只经 contextBridge 暴露 `DesktopBridge` 白名单；不暴露 ipcRenderer 本身（ADR-0210 §4）。
const platform: DesktopPlatform = process.platform === "win32" ? "win32" : "darwin";
// 深链监听数：从 0 到 1 报 ready、退回 0 报 unready，main 据此决定直投还是暂存。
let deepLinkListeners = 0;
const appVersion =
  process.argv.find((arg) => arg.startsWith(APP_VERSION_ARG))?.slice(APP_VERSION_ARG.length) ?? "";

contextBridge.exposeInMainWorld(DESKTOP_BRIDGE_KEY, {
  platform,
  appVersion,
  // 每个方法只转发参数到固定 channel，渲染层拿不到 ipcRenderer 本身、也选不了 channel。
  agentKeys: {
    get: (slot) => ipcRenderer.invoke(DESKTOP_AGENT_KEY_CHANNELS.get, slot),
    set: (slot, privateKey) => ipcRenderer.invoke(DESKTOP_AGENT_KEY_CHANNELS.set, slot, privateKey),
    delete: (slot) => ipcRenderer.invoke(DESKTOP_AGENT_KEY_CHANNELS.delete, slot),
  },
  windowChrome: {
    setColorScheme: (scheme) =>
      ipcRenderer.send(DESKTOP_WINDOW_CHROME_CHANNELS.setColorScheme, scheme),
  },
  notifications: {
    show: (request) => ipcRenderer.send(DESKTOP_NOTIFICATION_CHANNELS.show, request),
    dismiss: (id) => ipcRenderer.send(DESKTOP_NOTIFICATION_CHANNELS.dismiss, id),
    setBadgeCount: (count) => ipcRenderer.send(DESKTOP_NOTIFICATION_CHANNELS.badge, count),
    // 只把 route 字符串交给回调，不把 IpcRendererEvent（带 sender）漏进页面。
    onActivate: (listener) => {
      const handler = (_event: Electron.IpcRendererEvent, route: unknown) => {
        if (typeof route === "string") listener(route);
      };
      ipcRenderer.on(DESKTOP_NOTIFICATION_CHANNELS.activate, handler);
      return () => {
        ipcRenderer.removeListener(DESKTOP_NOTIFICATION_CHANNELS.activate, handler);
      };
    },
  },
  deepLinks: {
    // 订阅即向 main 报到：main 把渲染层就绪之前到的深链补投过来；最后一个退订时报 unready，免得投空。
    onOpen: (listener) => {
      const handler = (_event: Electron.IpcRendererEvent, route: unknown) => {
        if (typeof route === "string") listener(route);
      };
      ipcRenderer.on(DESKTOP_DEEP_LINK_CHANNELS.open, handler);
      if (deepLinkListeners++ === 0) ipcRenderer.send(DESKTOP_DEEP_LINK_CHANNELS.ready);
      let subscribed = true;
      return () => {
        if (!subscribed) return;
        subscribed = false;
        ipcRenderer.removeListener(DESKTOP_DEEP_LINK_CHANNELS.open, handler);
        if (--deepLinkListeners === 0) ipcRenderer.send(DESKTOP_DEEP_LINK_CHANNELS.unready);
      };
    },
    onConnectReturn: (listener) => {
      const handler = (_event: Electron.IpcRendererEvent, code: unknown) => {
        listener(typeof code === "string" ? code : null);
      };
      ipcRenderer.on(DESKTOP_DEEP_LINK_CHANNELS.connectReturn, handler);
      return () => {
        ipcRenderer.removeListener(DESKTOP_DEEP_LINK_CHANNELS.connectReturn, handler);
      };
    },
  },
  appUpdates: {
    // 先挂监听再取当前状态：订阅前就下好的版本补投一次；两路撞上同一版本时回调可能收到两次，调用方按版本幂等。
    onReady: (listener) => {
      const handler = (_event: Electron.IpcRendererEvent, version: unknown) => {
        if (typeof version === "string") listener(version);
      };
      ipcRenderer.on(DESKTOP_APP_UPDATE_CHANNELS.ready, handler);
      let subscribed = true;
      void ipcRenderer.invoke(DESKTOP_APP_UPDATE_CHANNELS.readyVersion).then((version: unknown) => {
        if (subscribed && typeof version === "string") listener(version);
      });
      return () => {
        subscribed = false;
        ipcRenderer.removeListener(DESKTOP_APP_UPDATE_CHANNELS.ready, handler);
      };
    },
    restart: () => ipcRenderer.send(DESKTOP_APP_UPDATE_CHANNELS.restart),
    checkNow: () => ipcRenderer.send(DESKTOP_APP_UPDATE_CHANNELS.checkNow),
  },
  securityNotices: {
    // 同 appUpdates：先挂监听再取当前待确认的通知补投；两路撞上同一条时回调可能收到两次，调用方按通知幂等。
    onNotice: (listener) => {
      const handler = (_event: Electron.IpcRendererEvent, notice: unknown) => {
        if (isSecurityNotice(notice)) listener(notice);
      };
      ipcRenderer.on(DESKTOP_SECURITY_NOTICE_CHANNELS.notice, handler);
      let subscribed = true;
      void ipcRenderer
        .invoke(DESKTOP_SECURITY_NOTICE_CHANNELS.current)
        .then((notice: unknown) => {
          if (subscribed && isSecurityNotice(notice)) listener(notice);
        })
        // 取不到当前通知（窗口正在关）不影响之后的推送。
        .catch(() => undefined);
      return () => {
        subscribed = false;
        ipcRenderer.removeListener(DESKTOP_SECURITY_NOTICE_CHANNELS.notice, handler);
      };
    },
    acknowledge: () => ipcRenderer.send(DESKTOP_SECURITY_NOTICE_CHANNELS.acknowledge),
    restart: () => ipcRenderer.send(DESKTOP_SECURITY_NOTICE_CHANNELS.restart),
  },
  desktopNode: {
    status: () => ipcRenderer.invoke(DESKTOP_NODE_CHANNELS.status) as Promise<DesktopNodeStatus>,
    onStatus: (listener) => {
      const handler = (_event: Electron.IpcRendererEvent, status: DesktopNodeStatus) =>
        listener(status);
      ipcRenderer.on(DESKTOP_NODE_CHANNELS.changed, handler);
      return () => {
        ipcRenderer.removeListener(DESKTOP_NODE_CHANNELS.changed, handler);
      };
    },
    // 只转发两个字符串：渲染层选不了别的参数。
    claim: ({ code, botOrigin }) =>
      ipcRenderer.invoke(DESKTOP_NODE_CHANNELS.claim, {
        code: String(code),
        botOrigin: String(botOrigin),
      }) as Promise<DesktopNodeClaimResult>,
    setEnabled: (enabled) => ipcRenderer.send(DESKTOP_NODE_CHANNELS.setEnabled, enabled === true),
    // 打开信任只请求弹窗（ADR-0275 §5）：这里没有「写入信任」的通道，结论只在 main 的加固确认窗产生。
    requestTrust: () => ipcRenderer.send(DESKTOP_NODE_CHANNELS.requestTrust),
    closeTrust: () => ipcRenderer.send(DESKTOP_NODE_CHANNELS.closeTrust),
    // 只拿二维码；钉不钉由 main 的加固确认窗决定，渲染层没有「写入审批公钥」的通道（ADR-0275 §5）。
    startApproverPairing: () =>
      ipcRenderer.invoke(
        DESKTOP_NODE_CHANNELS.startApproverPairing,
      ) as Promise<DesktopApproverPairingResult>,
    removeApprover: (approverId) =>
      ipcRenderer.send(DESKTOP_NODE_CHANNELS.removeApprover, String(approverId)),
    openExtensionInstall: () => ipcRenderer.send(DESKTOP_NODE_CHANNELS.openExtensionInstall),
    auditLog: {
      list: () =>
        ipcRenderer.invoke(DESKTOP_NODE_CHANNELS.auditLogList) as Promise<
          readonly DesktopAuditEntry[]
        >,
      exportJsonLines: () =>
        ipcRenderer.invoke(DESKTOP_NODE_CHANNELS.auditLogExport) as Promise<string>,
      clear: () => ipcRenderer.invoke(DESKTOP_NODE_CHANNELS.auditLogClear) as Promise<void>,
    },
  },
} satisfies DesktopBridge);

function isSecurityNotice(value: unknown): value is DesktopSecurityNotice {
  return value === "agent_key_reset" || value === "restart_required";
}
