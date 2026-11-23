// 私信推送默认开（SIGLA-2143 拍板第 5 条）：拿到系统通知权限即给当前账户开通 dm 订阅——权限本身已是用户同意，
// 不是「设置里一个默认开着的开关」（服务端没有订阅就发不出去）。用户在设置里关过（`declined`）就不再自动开；
// 没有 users 会话不弹登录，等用户登录后再开；dm_request 仍默认关，只走设置开关。
// 群里被 @ / 被回复（group_mention / group_reply，SIGLA-2293）同口径默认开：每个种类各自记 `declined`。
import { useEffect, useRef } from "react";
import { useLingui } from "@lingui/react/macro";
import { useMutation, useQuery } from "@tanstack/react-query";
import { getPermissionsAsync } from "expo-notifications";

import { useActiveSavedAccount } from "../auth/useActiveSavedAccount";
import { useMobileLocaleStore } from "../i18n/localeStore";
import { useIsAppActive } from "../navigation/appForeground";
import { useUserSession } from "../user-session/useUserSession";
import { AUTO_PUSH_KINDS, declinedKey, type AutoPushKind } from "./installation";
import { nativePushEnabled } from "./nativeNotifications";
import { notificationApi } from "./notificationApi";
import { notificationInstallation } from "./notificationStorage";
import { openPushSubscription } from "./registerNotifications";
import { useNotificationInstallation } from "./useNotificationSettings";

export function useDmPushAutoSubscribe(): void {
  const { t } = useLingui();
  const account = useActiveSavedAccount();
  const userSession = useUserSession(account);
  const session = userSession.session ?? null;
  const installation = useNotificationInstallation();
  const locale = useMobileLocaleStore((state) => state.locale);
  const active = useIsAppActive();
  const enabled = nativePushEnabled();
  const capabilities = useQuery({
    queryKey: ["notification-capabilities"],
    queryFn: notificationApi.capabilities,
    enabled,
    staleTime: 60_000,
    retry: false,
  });
  const wallet = session?.walletAddress.toLowerCase();
  const dueKinds: AutoPushKind[] =
    enabled && active && installation.loaded && session !== null && wallet !== undefined
      ? AUTO_PUSH_KINDS.filter(
          (kind) =>
            capabilities.data?.kinds[kind] === true &&
            !installation.declined.includes(declinedKey(wallet, kind)) &&
            !installation.subscriptions.some(
              (item) => item.kind === kind && item.walletAddress === wallet,
            ),
        )
      : [];
  const due = dueKinds.length > 0;
  const dueKey = dueKinds.join(",");
  // 每个账户每次回前台只试一次：失败（离线 / 会话失效）不在前台里循环重试。
  const attempted = useRef<string | null>(null);
  const { mutate: subscribe } = useMutation({
    mutationKey: ["notification-dm-auto"],
    scope: { id: "notification-installation-sync" },
    mutationFn: async (kinds: readonly AutoPushKind[]) => {
      if (session === null) return;
      // 只在权限已给时开：不替用户弹系统权限框（那一步归开关 / 引导）。
      if (!(await getPermissionsAsync()).granted) return;
      await notificationInstallation.load();
      for (const kind of kinds) await openPushSubscription(session, kind, locale, t`Messages`);
    },
    // 失败（离线 / 会话失效）安静吸收：下次回前台再试。
    onError: () => undefined,
  });
  // 外部系统同步：本机订阅集合 / 会话 / 权限就位后对齐服务端订阅。
  useEffect(() => {
    if (!active) attempted.current = null;
    const key = `${wallet}:${dueKey}`;
    if (!due || attempted.current === key) return;
    attempted.current = key;
    subscribe(dueKey === "" ? [] : (dueKey.split(",") as AutoPushKind[]));
  }, [active, due, dueKey, wallet, subscribe]);
}
