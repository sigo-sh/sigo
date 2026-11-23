import { useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { useLingui } from "@lingui/react/macro";
import { onlineManager, useMutation } from "@tanstack/react-query";
import {
  addNotificationReceivedListener,
  addNotificationResponseReceivedListener,
  addPushTokenListener,
  clearLastNotificationResponseAsync,
  getLastNotificationResponseAsync,
} from "expo-notifications";
import { useRootNavigationState, useRouter } from "expo-router";

import { useReadIdentity } from "../auth/readIdentityContext";
import { useActiveSavedAccount } from "../auth/useActiveSavedAccount";
import { notify } from "../feedback/feedback";
import { useMobileLocaleStore } from "../i18n/localeStore";
import { useIsAppActive } from "../navigation/appForeground";
import { useUserSession } from "../user-session/useUserSession";
import { dismissDmNotifications, setAppBadge } from "./dmNotificationCenter";
import { NotificationSetupError } from "./installation";
import {
  ensureDmChannels,
  getNotificationToken,
  nativePushEnabled,
  stopPushSubscriptions,
} from "./nativeNotifications";
import {
  readBotNotice,
  readDmNotice,
  readDmReadSync,
  readFillNotice,
  readGroupNotice,
  readSignNotice,
} from "./notificationPayload";
import { notificationInstallation } from "./notificationStorage";
import {
  flushNotificationRevocations,
  pruneInactiveSubscriptions,
  syncPushDevice,
} from "./registerNotifications";
import { useDmPushAutoSubscribe } from "./useDmPushAutoSubscribe";
import { useNotificationInstallation } from "./useNotificationSettings";
import { isDmConversationVisible } from "./visibleDmConversation";

/** 原生事件、账户切换和持久撤订队列只在根部接一次；不需要常驻后台 JS。 */
function useNotificationRuntime() {
  const { t } = useLingui();
  const identity = useReadIdentity();
  const owner = identity.address?.toLowerCase();
  const snapshot = useNotificationInstallation();
  const locale = useMobileLocaleStore((state) => state.locale);
  const active = useIsAppActive();
  const router = useRouter();
  const navigation = useRootNavigationState();
  const [response, setResponse] = useState<unknown>(null);
  const seen = useRef<Set<string> | null>(null);
  const clicked = useRef<Set<string> | null>(null);
  const enabled = nativePushEnabled();
  // 当前账户的 users 会话 user_id：私信推送 `u` 与它相同 = 当前账户的私信（不依赖本机是否持有订阅记录）。
  const activeUserId = useUserSession(useActiveSavedAccount()).session?.userId;
  useDmPushAutoSubscribe();
  // 私信两个 Android channel 先建好：服务端按 channelId 投，channel 不存在就不显示（SIGLA-2143）。
  const dmChannelName = t`Messages`;
  const dmRequestChannelName = t`Message requests`;
  useEffect(() => {
    if (!enabled) return;
    void ensureDmChannels({ dm: dmChannelName, dmRequest: dmRequestChannelName }).catch(
      () => undefined,
    );
  }, [enabled, dmChannelName, dmRequestChannelName]);
  // 切换活跃账户不撤订（ADR-0174 修订）：这里只做撤订队列、token / locale 同步与失效清理，不看当前是谁。
  const { mutate: reconcile } = useMutation({
    mutationKey: ["notification-sync"],
    scope: { id: "notification-installation-sync" },
    mutationFn: async () => {
      await notificationInstallation.load();
      if (!enabled && notificationInstallation.getSnapshot().subscriptions.length > 0)
        await stopPushSubscriptions(() => true);
      await flushNotificationRevocations();
      if (notificationInstallation.getSnapshot().subscriptions.length === 0) return;
      let token: string;
      try {
        token = await getNotificationToken(false, t`Fill notifications`);
      } catch (error) {
        // 系统里关了通知权限：本机全部停用并撤订，重新开启要用户再走一遍。
        if (error instanceof NotificationSetupError && error.kind === "permission")
          await stopPushSubscriptions(() => true);
        throw error;
      }
      await syncPushDevice(token, locale);
      await pruneInactiveSubscriptions();
    },
    retry: 1,
  });
  useEffect(() => {
    if (!active) return;
    reconcile();
    return onlineManager.subscribe((online) => {
      if (online) reconcile();
    });
  }, [active, locale, snapshot.revocations.length, reconcile]);
  useEffect(() => {
    const tokenListener = addPushTokenListener(() => reconcile());
    return () => tokenListener.remove();
  }, [reconcile]);
  useEffect(() => {
    const received = addNotificationReceivedListener((event) => {
      const data = event.request.content.data;
      // 前台收到已读同步（别的设备读过）：撤掉那些会话的通知、按服务端值设角标；Chats 打开后再按完整口径对账。
      const readSync = readDmReadSync(data);
      if (readSync !== null) {
        void dismissDmNotifications(readSync.conversationIds, readSync.userId);
        void setAppBadge(readSync.badge);
        return;
      }
      // 正在读的那条会话来了推送：横幅已被处理器压住，列表里也不留。
      const dm = readDmNotice(data);
      if (dm !== null && isDmConversationVisible(dm.userId, dm.conversationId))
        void dismissDmNotifications([dm.conversationId], dm.userId);
      if (seen.current === null) seen.current = new Set<string>();
      const observed = seen.current;
      const notice = readFillNotice(
        event.request.content.data,
        notificationInstallation.getSnapshot().subscriptions,
        owner,
        Date.now(),
      );
      if (
        !enabled ||
        !notice ||
        AppState.currentState !== "active" ||
        observed.has(notice.notificationId)
      )
        return;
      if (observed.size >= 500) observed.clear();
      observed.add(notice.notificationId);
      const coin = notice.coin;
      notify(t({ message: `New fill in ${coin}` }), "info", { whileSheetOpen: "show" });
    });
    return () => received.remove();
  }, [enabled, owner, t]);
  useEffect(() => {
    let mounted = true;
    const listener = addNotificationResponseReceivedListener((event) =>
      setResponse(event.notification.request.content.data),
    );
    void getLastNotificationResponseAsync()
      .then((event) => {
        if (mounted && event) setResponse(event.notification.request.content.data);
      })
      .catch(() => undefined);
    return () => {
      mounted = false;
      listener.remove();
    };
  }, []);
  useEffect(() => {
    if (
      !response ||
      !snapshot.loaded ||
      !navigation?.key ||
      identity.status === "loading" ||
      (identity.status === "authenticated" && !owner)
    )
      return;
    const notice = readFillNotice(response, snapshot.subscriptions, owner, Date.now());
    const bot = readBotNotice(response);
    const sign = readSignNotice(response);
    const dm = readDmNotice(response);
    const group = readGroupNotice(response);
    if (clicked.current === null) clicked.current = new Set<string>();
    const handled = clicked.current;
    if (enabled && group && !handled.has(group.notificationId)) {
      if (handled.size >= 500) handled.clear();
      handled.add(group.notificationId);
      // 当前账户的群提及直达那条消息（PRD §F）；别的本机账户的先进 Chats，由 `u` 深链切账户（同私信）。
      const current =
        group.userId === activeUserId ||
        snapshot.subscriptions.some(
          (item) => item.userId === group.userId && item.walletAddress === owner,
        );
      if (current)
        router.push({
          pathname: "/groups/[groupId]",
          params: {
            groupId: group.groupId,
            channel: group.channelId,
            seq: String(group.seq),
          },
        });
      else router.navigate({ pathname: "/(tabs)/bot", params: { u: group.userId } });
    } else if (enabled && dm && !handled.has(dm.notificationId)) {
      if (handled.size >= 500) handled.clear();
      handled.add(dm.notificationId);
      // 当前账户的私信直接进会话；别的本机账户的先进 Chats，由 `u` 深链切账户（同 bot 所有者级通知）。
      const current =
        dm.userId === activeUserId ||
        snapshot.subscriptions.some(
          (item) => item.userId === dm.userId && item.walletAddress === owner,
        );
      if (current && dm.peerId !== null)
        router.push({ pathname: "/messages/[userId]", params: { userId: dm.peerId } });
      else router.navigate({ pathname: "/(tabs)/bot", params: { u: dm.userId } });
    } else if (enabled && sign && !handled.has(sign.notificationId)) {
      if (handled.size >= 500) handled.clear();
      handled.add(sign.notificationId);
      // 收件箱按当前账户会话拉取；前台的 PhoneSignRuntime 同时会把新请求直接弹成金库原生签名窗（ADR-0250 §5）。
      router.push("/sign-requests");
    } else if (enabled && bot && bot.desktopApproval !== null && !handled.has(bot.notificationId)) {
      if (handled.size >= 500) handled.clear();
      handled.add(bot.notificationId);
      // 桌面节点动作确认（SIGLA-2253）：直接进手机批准卡（按当前账户的会话拉取；别的账户拉不到时卡上说明）。
      router.push({ pathname: "/desktop-approval", params: { r: bot.desktopApproval } });
    } else if (
      enabled &&
      bot &&
      bot.connection !== null &&
      bot.userId === activeUserId &&
      !handled.has(bot.notificationId)
    ) {
      if (handled.size >= 500) handled.clear();
      handled.add(bot.notificationId);
      // 连接待重新授权（SIGLA-2393，ADR-0295 §9）：当前账户的直接进连接详情（Reconnect 是首屏主操作）；别的本机账户的走下面的
      // Bot tab 深链先切账户。
      router.push({ pathname: "/bot-connection", params: { connection: bot.connection } });
    } else if (enabled && bot && !handled.has(bot.notificationId)) {
      if (handled.size >= 500) handled.clear();
      handled.add(bot.notificationId);
      // 切账户 / 撤订 / 选 bot / 定位消息全由 Bot tab 的深链处理（`botDeepLink`），这里只带不透明 ID 过去。
      router.navigate({
        pathname: "/(tabs)/bot",
        params: {
          u: bot.userId,
          ...(bot.botId === null || bot.messageId === null
            ? {}
            : { bot: bot.botId, m: bot.messageId }),
          ...(bot.to === null ? {} : { to: bot.to }),
        },
      });
    } else if (enabled && notice && !handled.has(notice.notificationId)) {
      if (handled.size >= 500) handled.clear();
      handled.add(notice.notificationId);
      router.push({
        pathname: "/market/[...coin]",
        params: { coin: [notice.coin], protocol: "1" },
      });
    }
    void clearLastNotificationResponseAsync().catch(() => undefined);
  }, [
    enabled,
    response,
    snapshot.loaded,
    snapshot.subscriptions,
    owner,
    navigation?.key,
    identity.status,
    activeUserId,
    router,
  ]);
}

export function NotificationRuntime() {
  useNotificationRuntime();
  return null;
}
