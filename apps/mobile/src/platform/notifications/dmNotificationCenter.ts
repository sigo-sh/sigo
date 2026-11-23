// 本机通知中心里的私信通知（SIGLA-2143，spike docs/spikes/dm-push-revocation）：撤销已显示的通知只能客户端做。
// 远程通知的系统 identifier 不可预知（iOS 是 UUID），所以按 data.conversationId 枚举后逐条撤；
// Android 上 Expo 把服务端的 `tag`（= 会话 ID）当 identifier，先按它快撤一次，再枚举兜底。
import { Platform } from "react-native";
import {
  dismissNotificationAsync,
  getPresentedNotificationsAsync,
  setBadgeCountAsync,
} from "expo-notifications";

import { readDmNotice } from "./notificationPayload";

/** 撤掉本机上属于这些会话的私信通知（`userId` 给定时只撤该账户的）。失败安静吸收：下次对账再撤。 */
export async function dismissDmNotifications(
  conversationIds: readonly string[],
  userId?: string,
): Promise<void> {
  if (conversationIds.length === 0) return;
  const targets = new Set(conversationIds);
  try {
    if (Platform.OS === "android")
      await Promise.allSettled(conversationIds.map((id) => dismissNotificationAsync(id)));
    const presented = await getPresentedNotificationsAsync();
    await Promise.allSettled(
      presented.flatMap((notification) => {
        const notice = readDmNotice(notification.request.content.data);
        return notice !== null &&
          targets.has(notice.conversationId) &&
          (userId === undefined || notice.userId === userId)
          ? [dismissNotificationAsync(notification.request.identifier)]
          : [];
      }),
    );
  } catch {
    // 通知中心读不到（权限被收回等）：没有可撤的。
  }
}

/** App 图标角标（iOS 需要角标权限；Android 视 launcher 支持）。失败安静吸收。 */
export async function setAppBadge(count: number): Promise<void> {
  await setBadgeCountAsync(Math.max(0, count)).catch(() => false);
}

/** 前台对账：撤掉该账户里已经读完（不在未读集合里）的私信会话的通知。 */
export async function dismissReadDmNotifications(
  userId: string,
  unreadConversationIds: ReadonlySet<string>,
): Promise<void> {
  try {
    const presented = await getPresentedNotificationsAsync();
    await Promise.allSettled(
      presented.flatMap((notification) => {
        const notice = readDmNotice(notification.request.content.data);
        return notice !== null &&
          notice.userId === userId &&
          !unreadConversationIds.has(notice.conversationId)
          ? [dismissNotificationAsync(notification.request.identifier)]
          : [];
      }),
    );
  } catch {
    // 通知中心读不到：没有可撤的。
  }
}
