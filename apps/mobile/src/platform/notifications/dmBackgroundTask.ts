// 私信已读同步的后台 task（SIGLA-2143，spike docs/spikes/dm-push-revocation §2.4 / §3.3）：别的设备读过私信后，
// 服务端发一条静默推送（iOS `content-available`、Android data-only），系统在后台唤醒 JS 跑这里——
// 撤掉本机上那些会话已显示的通知，并把 App 角标设成服务端算的值。尽力而为：iOS 限流 / 强杀会丢，App 回前台再对账。
// 🔴 必须在入口（index.js）最早期 import：后台被唤醒时只加载 bundle，不渲染 React 树。
import { registerTaskAsync, type NotificationTaskPayload } from "expo-notifications";
import { defineTask } from "expo-task-manager";

import { dismissDmNotifications, setAppBadge } from "./dmNotificationCenter";
import { readDmReadSync } from "./notificationPayload";

export const DM_BACKGROUND_TASK = "sigla-dm-read-sync";

/**
 * 任务入参里的业务 data（Expo 按平台包法不同）：Android 在 `data.dataString`（JSON 串）/ `data.body`，
 * iOS 在 userInfo 的 `body`（Expo Push 把 data 放这里）。逐个候选试，认不出就 null。
 */
export function dmTaskData(payload: unknown): unknown {
  if (typeof payload !== "object" || payload === null || !("data" in payload)) return null;
  const data = payload.data;
  if (typeof data !== "object" || data === null) return null;
  const candidates: unknown[] = [];
  if ("dataString" in data && typeof data.dataString === "string") candidates.push(data.dataString);
  if ("body" in data) candidates.push(data.body);
  candidates.push(data);
  for (const candidate of candidates) {
    let value = candidate;
    if (typeof value === "string")
      try {
        value = JSON.parse(value) as unknown;
      } catch {
        continue;
      }
    if (readDmReadSync(value) !== null) return value;
  }
  return null;
}

defineTask<NotificationTaskPayload>(DM_BACKGROUND_TASK, async ({ data, error }) => {
  if (error) return;
  const sync = readDmReadSync(dmTaskData(data));
  if (sync === null) return;
  await dismissDmNotifications(sync.conversationIds, sync.userId);
  await setAppBadge(sync.badge);
});

// 注册失败（Expo Go / 不支持的平台）安静吸收：没有后台撤销，App 回前台照样对账。
void registerTaskAsync(DM_BACKGROUND_TASK).catch(() => undefined);
