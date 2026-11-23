import { useSyncExternalStore } from "react";
import { useLingui } from "@lingui/react/macro";
import { useMutation, useMutationState, useQuery } from "@tanstack/react-query";

import { useAuthGateBranch } from "../auth/AuthGate";
import { useActiveSavedAccount } from "../auth/useActiveSavedAccount";
import { notify } from "../feedback/feedback";
import { useMobileLocaleStore } from "../i18n/localeStore";
import { useUserSession } from "../user-session/useUserSession";
import { mobileUserSession } from "../users/mobileUserSession";
import { userSessionMetadataOf } from "../users/userSessionAccess";
import { isAutoPushKind, NotificationSetupError, type PushKind } from "./installation";
import { nativePushEnabled } from "./nativeNotifications";
import { notificationApi } from "./notificationApi";
import { notificationInstallation } from "./notificationStorage";
import {
  flushNotificationRevocations,
  openPushSubscription,
  stopAndRevoke,
} from "./registerNotifications";

export function useNotificationInstallation() {
  return useSyncExternalStore(
    notificationInstallation.subscribe,
    notificationInstallation.getSnapshot,
    notificationInstallation.getSnapshot,
  );
}

/** 其他本人账户在本设备上的订阅（多账户列表：切换账户不撤订，这里可单独关掉）。 */
export interface DeviceAccountSubscriptions {
  walletAddress: string;
  kinds: readonly PushKind[];
}

export function useNotificationSettings() {
  const { t } = useLingui();
  const branch = useAuthGateBranch();
  const account = useActiveSavedAccount();
  const signable = branch.kind === "authed" && account !== undefined;
  const userSession = useUserSession(signable ? account : undefined);
  const locale = useMobileLocaleStore((state) => state.locale);
  const installation = useNotificationInstallation();
  const enabled = nativePushEnabled();
  const wallet = signable ? account.address.toLowerCase() : undefined;
  const mine = installation.subscriptions.filter((item) => item.walletAddress === wallet);
  // 状态同步（撤订队列 / token / 失效清理）由 NotificationRuntime 的 reconcile 负责，这里只读它的结果。
  const syncStates = useMutationState({
    filters: { mutationKey: ["notification-sync"] },
    select: (mutation) => mutation.state.status,
  });
  const capabilities = useQuery({
    queryKey: ["notification-capabilities"],
    queryFn: notificationApi.capabilities,
    enabled,
    staleTime: 60_000,
    retry: false,
  });
  // 开通时传给 Android 的 channel 名（只有 fills 用到；私信 channel 由 NotificationRuntime 建）。
  const channelNames: Record<PushKind, string> = {
    fills: t`Fill notifications`,
    bot: t`Bot notifications`,
    sign: t`Sign requests`,
    dm: t`Messages`,
    dm_request: t`Message requests`,
    group_mention: t`Messages`,
    group_reply: t`Messages`,
    group_digest: t`Messages`,
  };
  const toggle = useMutation({
    mutationFn: async ({ kind, on }: { kind: PushKind; on: boolean }) => {
      if (!wallet) throw new Error("notification-account-required");
      // dm 默认开（拿到通知权限即自动开通）：用户手动关过就记下，不再自动开；手动开回即清掉（SIGLA-2143）。
      if (isAutoPushKind(kind)) await notificationInstallation.setDeclined(wallet, kind, !on);
      if (!on) {
        await stopAndRevoke((item) => item.walletAddress === wallet && item.kind === kind);
        return;
      }
      // 没有 users 会话就先登录一次（与 Profile / Bot 同一次兑换，不会弹第二次签名）。
      if (userSession.session == null) await userSession.signIn();
      const session = userSessionMetadataOf(mobileUserSession.snapshot());
      if (!session || session.walletAddress !== wallet) throw new NotificationSetupError("session");
      await flushNotificationRevocations().catch(() => undefined);
      await openPushSubscription(session, kind, locale, channelNames[kind]);
    },
    onError: (error) => {
      const message =
        error instanceof NotificationSetupError && error.kind === "permission"
          ? t`Allow notifications in system settings, then try again.`
          : error instanceof NotificationSetupError && error.kind === "session"
            ? t`Sign in to Sigla with this wallet, then try again.`
            : t`Could not update notifications. Check your connection and try again.`;
      notify(message, "error", { whileSheetOpen: "show" });
    },
  });
  const turnOffAccount = useMutation({
    mutationFn: async (walletAddress: string) => {
      await stopAndRevoke((item) => item.walletAddress === walletAddress);
    },
    onError: () =>
      notify(t`Could not save notification settings. Please try again.`, "error", {
        whileSheetOpen: "show",
      }),
  });
  const others = new Map<string, PushKind[]>();
  for (const item of installation.subscriptions)
    if (item.walletAddress !== wallet)
      others.set(item.walletAddress, [...(others.get(item.walletAddress) ?? []), item.kind]);
  return {
    installation,
    subscribed: (kind: PushKind) => mine.some((item) => item.kind === kind),
    available: (kind: PushKind) =>
      enabled && capabilities.data?.enabled === true && capabilities.data.kinds[kind],
    toggle,
    turnOffAccount,
    statusFailed: syncStates.at(-1) === "error",
    otherAccounts: Array.from(others, ([walletAddress, kinds]) => ({
      walletAddress,
      kinds,
    })) satisfies DeviceAccountSubscriptions[],
    canSubscribe: signable && userSession.nativeLoginAvailability === "ready",
    /** 本账户会话闲置过期 / 判定被盗：入口显示一行提示（SIGLA-2066）。 */
    signedOutNotice:
      userSession.nativeLoginAvailability === "ready" ? userSession.signedOutNotice : null,
    /** 用户点了提示才登录；取消安静吸收，真实失败提示一次。 */
    signIn: () => {
      userSession.signIn().catch(() => {
        notify(t`Couldn’t sign in. Please try again.`, "error");
      });
    },
  };
}
