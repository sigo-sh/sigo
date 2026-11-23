import { app, BrowserWindow, ipcMain, Notification } from "electron";

import { DESKTOP_NOTIFICATION_CHANNELS } from "@sigla/desktop-bridge";

import { revealWindow } from "./mainWindow";
import { isAppUrl } from "./navigation";
import {
  parseBadgeCount,
  parseNotificationId,
  parseNotificationRequest,
  shouldShowNotification,
} from "./notifications";

/**
 * 系统通知（ADR-0210 §6）：渲染层送来已本地化的成交 / 强平 / 私信通知，窗口失焦才弹；
 * 点击 → 窗口回到前台，把 route 回传渲染层自行导航（不 reload）。
 * 带 `id` 的（私信，SIGLA-2143）同 id 只留一条，`dismiss(id)` 撤销：桌面通知是本地生成的，撤销是确定性的
 *（不受 APNs / FCM 静默推送限流）——macOS 用 `Notification.remove` 连通知中心里的一起撤，其余平台 `close()`。
 * 只认本 origin 主 frame 发来的调用；其余静默丢弃（单向 send，无回包可报错）。
 */
export function installNotifications(appOrigin: string): void {
  // 🔴 Electron 的 Notification 被 GC 后点击事件不再触发：存活期内持有引用，点击 / 关闭 / 失败后释放。
  const alive = new Set<Notification>();
  const byId = new Map<string, Notification>();
  const fromApp = (event: Electron.IpcMainEvent) => {
    const frame = event.senderFrame;
    return !!frame && frame.parent === null && isAppUrl(frame.url, appOrigin);
  };
  const dismiss = (id: string) => {
    byId.get(id)?.close();
    byId.delete(id);
    if (process.platform === "darwin") Notification.remove(id);
  };

  ipcMain.on(DESKTOP_NOTIFICATION_CHANNELS.dismiss, (event, raw: unknown) => {
    const id = parseNotificationId(raw);
    if (fromApp(event) && id !== null) dismiss(id);
  });
  ipcMain.on(DESKTOP_NOTIFICATION_CHANNELS.badge, (event, raw: unknown) => {
    const count = parseBadgeCount(raw);
    if (fromApp(event) && count !== null) app.setBadgeCount(count);
  });

  ipcMain.on(DESKTOP_NOTIFICATION_CHANNELS.show, (event, raw: unknown) => {
    if (!fromApp(event)) return;
    const request = parseNotificationRequest(raw);
    const window = BrowserWindow.fromWebContents(event.sender);
    if (!request || !window || !shouldShowNotification(window)) return;
    if (!Notification.isSupported()) return;

    // 同 id（同一会话）新的替换旧的：先撤旧的，再弹新的。
    if (request.id !== undefined) dismiss(request.id);
    // 成交 / 强平都有自己的提示音通道（交易页 FillSound），系统通知默认不出声；私信显式要声音。
    const notification = new Notification({
      title: request.title,
      body: request.body,
      silent: request.silent ?? true,
      ...(request.id === undefined ? {} : { id: request.id, groupId: request.id }),
    });
    const release = () => {
      alive.delete(notification);
      if (request.id !== undefined && byId.get(request.id) === notification)
        byId.delete(request.id);
    };
    notification.on("click", () => {
      release();
      if (window.isDestroyed()) return;
      revealWindow(window);
      window.webContents.send(DESKTOP_NOTIFICATION_CHANNELS.activate, request.route);
    });
    notification.on("close", release);
    notification.on("failed", release);
    alive.add(notification);
    if (request.id !== undefined) byId.set(request.id, notification);
    notification.show();
  });
}
