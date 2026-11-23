import { Platform } from "react-native";
import { HTTPError } from "ky";

import { ensureLoginDevice } from "../users/loginInstallation";
import {
  readUserSessionCredential,
  settleRejectedUserSession,
  type UserSessionMetadata,
} from "../users/userSessionAccess";
import {
  MANAGEMENT_SECRET_PATTERN,
  NotificationSetupError,
  SUBSCRIPTION_ID_PATTERN,
  type PushKind,
  type PushSubscriptionRecord,
} from "./installation";
import {
  getNotificationToken,
  nativePushEnabled,
  stopPushSubscriptions,
} from "./nativeNotifications";
import { notificationApi } from "./notificationApi";
import { notificationInstallation } from "./notificationStorage";

/** server 已不认这条订阅 / 凭据（撤销、换发、清理）的响应。 */
function isHttpStatus(error: unknown, statuses: readonly number[]): boolean {
  return error instanceof HTTPError && statuses.includes(error.response.status);
}

/**
 * 用当前账户的 users 会话开通本设备的一种推送（ADR-0174 修订）。会话 token 只在这一次请求里现读现用；
 * 回来的管理凭据存 Keychain，之后的换 token / 撤订都只用它。会话被拒（401）⇒ 只结束发起这次请求的那条会话。
 */
export async function openPushSubscription(
  session: UserSessionMetadata,
  kind: PushKind,
  locale: string,
  channelName: string,
): Promise<void> {
  if (!nativePushEnabled() || (Platform.OS !== "ios" && Platform.OS !== "android"))
    throw new Error("notification-unavailable");
  await notificationInstallation.load();
  await ensureLoginDevice(session);
  const token = await getNotificationToken(true, channelName);
  // 同一台设备已有订阅、server 登记的却是旧 token：先用已有凭据同步，否则 server 会拒绝开通（防改投）。
  await syncPushDevice(token, locale);
  const credential = await readUserSessionCredential(session);
  if (credential.kind === "stale") throw new Error("notification-account-changed");
  if (credential.kind === "missing") {
    await settleRejectedUserSession(session);
    throw new NotificationSetupError("session");
  }
  let opened: Awaited<ReturnType<typeof notificationApi.open>>;
  try {
    opened = await notificationApi.open(session.apiOrigin, credential.accessToken, {
      installationId: notificationInstallation.getSnapshot().installationId,
      token,
      locale,
      platform: Platform.OS,
      kind,
    });
  } catch (error) {
    if (isHttpStatus(error, [401])) {
      await settleRejectedUserSession(session);
      throw new NotificationSetupError("session");
    }
    throw error;
  }
  if (
    !SUBSCRIPTION_ID_PATTERN.test(opened.subscriptionId) ||
    opened.kind !== kind ||
    !MANAGEMENT_SECRET_PATTERN.test(opened.managementSecret)
  )
    throw new Error("invalid-notification-subscription");
  await notificationInstallation.add({
    subscriptionId: opened.subscriptionId,
    kind,
    userId: session.userId,
    walletAddress: session.walletAddress.toLowerCase(),
    apiOrigin: session.apiOrigin,
    managementSecret: opened.managementSecret,
    token,
    locale,
  });
}

/** 撤订队列：逐条用各自的管理凭据撤；server 已不认识的（404 / 401）也算撤完。 */
export async function flushNotificationRevocations(): Promise<void> {
  for (const item of notificationInstallation.getSnapshot().revocations) {
    try {
      await notificationApi.revoke(item);
    } catch (error) {
      if (!isHttpStatus(error, [401, 404])) throw error;
    }
    await notificationInstallation.acknowledgeRevocation(item.subscriptionId);
  }
}

/**
 * 本机 Expo token / locale 变了：每个 API origin 用一条订阅的管理凭据同步一次设备行（同 origin 的订阅共享设备）。
 * 某条凭据 server 已不认 ⇒ 本机忘掉它，换下一条重试。
 */
export async function syncPushDevice(token: string, locale: string): Promise<void> {
  const origins = new Set(
    notificationInstallation
      .getSnapshot()
      .subscriptions.filter((item) => item.token !== token || item.locale !== locale)
      .map((item) => item.apiOrigin),
  );
  for (const origin of origins) {
    for (const item of notificationInstallation
      .getSnapshot()
      .subscriptions.filter((candidate) => candidate.apiOrigin === origin)) {
      try {
        await notificationApi.updateDevice(item, { token, locale });
        await notificationInstallation.deviceSynced(origin, token, locale);
        break;
      } catch (error) {
        if (!isHttpStatus(error, [401, 404, 409])) throw error;
        await notificationInstallation.forget(item.subscriptionId);
      }
    }
  }
}

/** 本机停用并尽力联网撤订（失败的留在撤订队列，下次前台 / 联网再撤）。 */
export async function stopAndRevoke(
  predicate: (item: PushSubscriptionRecord) => boolean,
): Promise<void> {
  await stopPushSubscriptions(predicate);
  await flushNotificationRevocations().catch(() => undefined);
}

/**
 * 逐条问 server 订阅是否仍有效：已撤销 / 设备被 Expo 判失效 / 已不存在 ⇒ 本机停用这一条（其余账户不受影响）。
 * 设备失效但本机 token 已换新的情况，在这之前已由 `syncPushDevice` 恢复。
 */
export async function pruneInactiveSubscriptions(): Promise<void> {
  const dead = new Set<string>();
  for (const item of notificationInstallation.getSnapshot().subscriptions) {
    try {
      if (!(await notificationApi.status(item)).active) dead.add(item.subscriptionId);
    } catch (error) {
      if (!isHttpStatus(error, [401, 404])) throw error;
      dead.add(item.subscriptionId);
    }
  }
  if (dead.size > 0) await stopAndRevoke((item) => dead.has(item.subscriptionId));
}
