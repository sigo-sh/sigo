import { Platform } from "react-native";
import Constants from "expo-constants";
import {
  AndroidImportance,
  cancelAllScheduledNotificationsAsync,
  dismissAllNotificationsAsync,
  getExpoPushTokenAsync,
  getPermissionsAsync,
  requestPermissionsAsync,
  setNotificationChannelAsync,
  setNotificationHandler,
  unregisterForNotificationsAsync,
} from "expo-notifications";

import { platformRuntime } from "../../boot/platformRuntime";
import { NotificationSetupError, type PushSubscriptionRecord } from "./installation";
import { readBotNotice, readDmNotice, readGroupNotice } from "./notificationPayload";
import { notificationInstallation } from "./notificationStorage";
import { isBotThreadVisible } from "./visibleBotThread";
import { isDmConversationVisible } from "./visibleDmConversation";

export function nativePushEnabled(): boolean {
  return (
    platformRuntime.network.getCurrentNetwork() === "testnet" &&
    (Platform.OS === "ios"
      ? process.env.EXPO_PUBLIC_FILL_NOTIFICATIONS_IOS === "true"
      : Platform.OS === "android" && process.env.EXPO_PUBLIC_FILL_NOTIFICATIONS_ANDROID === "true")
  );
}

let unregistering: Promise<unknown> = Promise.resolve();

export async function getNotificationToken(
  requestPermission: boolean,
  channelName: string,
): Promise<string> {
  await unregistering;
  if (Platform.OS === "android")
    await setNotificationChannelAsync("fills-silent", {
      name: channelName,
      importance: AndroidImportance.DEFAULT,
      sound: null,
      enableVibrate: false,
      vibrationPattern: [0],
    });
  let permission = await getPermissionsAsync();
  if (!permission.granted && requestPermission && permission.canAskAgain)
    // 私信要出声、App 图标要角标（SIGLA-2143）：iOS 只有显式申请才保证 allowsBadge（Expo 文档）。
    permission = await requestPermissionsAsync({
      ios: { allowAlert: true, allowBadge: true, allowSound: true },
    });
  if (!permission.granted) throw new NotificationSetupError("permission");
  const extra: unknown = Constants.expoConfig?.extra;
  const eas = typeof extra === "object" && extra !== null && "eas" in extra ? extra.eas : undefined;
  const fallback =
    typeof eas === "object" && eas !== null && "projectId" in eas ? eas.projectId : undefined;
  const projectId = Constants.easConfig?.projectId ?? fallback;
  if (typeof projectId !== "string") throw new Error("notification-project-unavailable");
  return (await getExpoPushTokenAsync({ projectId })).data;
}

/**
 * 私信的两个 Android channel（SIGLA-2143）：服务端按 `channelId` 投；channel 不存在时 Android 不显示。
 * dm 正常提醒（出声），dm_request 低重要性——不响铃不横幅、只进通知栏（拍板第 2 条）。启动时建一次（幂等）。
 */
export async function ensureDmChannels(names: {
  readonly dm: string;
  readonly dmRequest: string;
}): Promise<void> {
  if (Platform.OS !== "android") return;
  await Promise.all([
    setNotificationChannelAsync("dm", {
      name: names.dm,
      importance: AndroidImportance.HIGH,
      sound: "default",
    }),
    setNotificationChannelAsync("dm_request", {
      name: names.dmRequest,
      importance: AndroidImportance.LOW,
      sound: null,
      enableVibrate: false,
    }),
  ]);
}

const SILENT = {
  shouldShowBanner: false,
  shouldShowList: false,
  shouldPlaySound: false,
  shouldSetBadge: false,
} as const;

/**
 * 前台通知怎么呈现：成交提醒不出系统横幅（App 内 toast 接管）；bot 推送照常出横幅，只有正停在那条线程时静默
 *（线程里已经看得到，SIGLA-1663）。所有者级系统通知没有线程，前台恒出横幅。私信同理：正停在那条会话时静默；
 * 消息请求只进通知列表、不弹横幅不出声（SIGLA-2143）。
 */
export function installNotificationHandler(): void {
  setNotificationHandler({
    handleNotification: (notification) => {
      const dm = readDmNotice(notification.request.content.data);
      if (dm !== null) {
        if (isDmConversationVisible(dm.userId, dm.conversationId)) return Promise.resolve(SILENT);
        return Promise.resolve(
          dm.kind === "dm_request"
            ? { ...SILENT, shouldShowList: true }
            : { ...SILENT, shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true },
        );
      }
      // 群里被 @ / 被回复：前台照常出横幅（是否该推已由收件箱按通知级别判过）。
      if (readGroupNotice(notification.request.content.data) !== null)
        return Promise.resolve({
          ...SILENT,
          shouldShowBanner: true,
          shouldShowList: true,
          shouldPlaySound: true,
        });
      const bot = readBotNotice(notification.request.content.data);
      if (bot === null || (bot.botId !== null && isBotThreadVisible(bot.userId, bot.botId)))
        return Promise.resolve(SILENT);
      return Promise.resolve({
        ...SILENT,
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: true,
      });
    },
  });
}

/**
 * 本机停用匹配的订阅并排队撤订（凭据先落盘，联网后由 flush 撤）。本机一条订阅都不剩时再清已显示的通知、
 * 注销平台 token——三个动作互不替代（ADR-0174）。
 */
export async function stopPushSubscriptions(
  predicate: (item: PushSubscriptionRecord) => boolean,
): Promise<void> {
  try {
    await notificationInstallation.remove(predicate);
  } finally {
    if (notificationInstallation.getSnapshot().subscriptions.length === 0)
      // 平台操作不阻塞退出，下次开启要等它结束以免注销新 token。
      unregistering = Promise.allSettled([
        dismissAllNotificationsAsync(),
        cancelAllScheduledNotificationsAsync(),
        unregisterForNotificationsAsync(),
      ]);
  }
}

/** 移除账户 / 登出：撤本设备该账户的全部订阅（fills 与 bot），保留其他账户的。 */
export async function stopAccountNotifications(address: string): Promise<void> {
  const wallet = address.toLowerCase();
  await stopPushSubscriptions((item) => item.walletAddress === wallet);
}
