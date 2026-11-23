/**
 * 推送用例的装配点（SIG-126，做法同 SIG-31 的 `socialServer(c)`）：一次装好 NOTIFICATION_DB 仓储、users / 收件箱适配器、
 * Expo 网关与 fills 流控制。路由、Queue consumer、cron 与 NotificationStream DO 都从这里取，不再各自碰库。
 * 绑定按调用现取；NOTIFICATION_DB 未绑定时显式 fail-closed（日志 + 503，ADR-0330 §7），不静默降级。
 */
import {
  createD1NotificationStore,
  createExpoPushGateway,
  createNotifications,
  loadFillOwners,
  NotificationError,
  type ConversationPushSource,
  type FillOwners,
  type FillStreamControl,
  type NotificationFeatures,
  type Notifications,
  type NotificationStore,
  type NotificationUsers,
} from "@sigla/notifications/server";
import { createD1SocialSettingsRepository } from "@sigla/social/server";
import {
  createD1UserRepository,
  createInstallationLoginReader,
  findPublicUserCards,
  userCredentials,
  verifySession,
} from "@sigla/users/server";

import type { Env } from "../../bindings";
import { avatarUrlResolver } from "../users/avatarStorage";
import { followCountSource } from "../users/followCounts";

/** fills 数据源 DO 的实例名（一个免费 pilot 共享一条 WS）。 */
export const FILL_STREAM_NAME = "testnet-pilot";

/** 推送栈整体开关：开通要验 users 会话，投递要两条推送车道（ADR-0330 §4）与 Expo 凭据，缺一即关闭。 */
export function notificationsAvailable(env: Env): boolean {
  return (
    env.NOTIFICATIONS_ENABLED === "true" &&
    !!env.NOTIFICATION_DB &&
    !!env.PUSH_TXN_QUEUE &&
    !!env.PUSH_SOCIAL_QUEUE &&
    !!env.USER_DB &&
    !!env.EXPO_ACCESS_TOKEN
  );
}

/** fills 另需成交数据源：一条共享 WS 的 NotificationStream，只接 testnet（免费 pilot 口径）。 */
export function fillNotificationsAvailable(env: Env): boolean {
  return (
    notificationsAvailable(env) &&
    env.NOTIFICATIONS_NETWORK === "testnet" &&
    !!env.NOTIFICATION_STREAM
  );
}

/** 私信 / 群推送另需收件箱 DO（推送决策与回查都在那里）与社交库（预览开关），SIGLA-2143。 */
export function conversationNotificationsAvailable(env: Env): boolean {
  return notificationsAvailable(env) && !!env.SOCIAL_INBOX && !!env.SOCIAL_DB;
}

export function notificationFeatures(env: Env): NotificationFeatures {
  return {
    enabled: notificationsAvailable(env),
    fills: fillNotificationsAvailable(env),
    conversations: conversationNotificationsAvailable(env),
  };
}

let unboundLogged = false;

/**
 * 推送开关开着却没绑 NOTIFICATION_DB = 配置错（ADR-0330 §7）：显式 fail-closed——每个 isolate 记一次错误日志，
 * 调用方回 503 / 让 Queue 重试，不当成「推送关着」静默放过。开关关着的 env 不算（生产绑了库但未启用属正常）。
 */
export function notificationDbUnbound(env: Env): boolean {
  if (env.NOTIFICATIONS_ENABLED !== "true" || env.NOTIFICATION_DB) return false;
  if (!unboundLogged) {
    unboundLogged = true;
    console.error(JSON.stringify({ event: "notification_db_unbound" }));
  }
  return true;
}

/** NOTIFICATION_DB 仓储：每个授权操作从主库开始（撤订不受旧 bookmark 或副本延迟影响）；未绑定 = 503。 */
export function notificationStore(env: Env): NotificationStore {
  if (!env.NOTIFICATION_DB) {
    notificationDbUnbound(env);
    throw new NotificationError(503, "notifications unavailable");
  }
  return createD1NotificationStore(env.NOTIFICATION_DB.withSession("first-primary"));
}

function usersDb(env: Env, constraint: D1SessionConstraint = "first-primary"): D1DatabaseSession {
  if (!env.USER_DB) throw new NotificationError(503, "users unavailable");
  return env.USER_DB.withSession(constraint);
}

/** users 适配器（Conformist，只经 `@sigla/users/server`）。 */
function notificationUsers(env: Env): NotificationUsers {
  const repository = () =>
    createD1UserRepository(usersDb(env), avatarUrlResolver(env), followCountSource(env));
  const logins = () => createInstallationLoginReader(usersDb(env));
  return {
    async verifySession(bearer, now) {
      const session = await verifySession(
        { repository: repository(), credentials: userCredentials },
        bearer,
        now,
      );
      return session ? { userId: session.userId, sessionId: session.sessionId ?? null } : null;
    },
    sessionLogin: (userId, sessionId) => logins().session(userId, sessionId),
    loginCurrent: (userId, installationId, deviceId, generation) =>
      logins().current(userId, installationId, deviceId, generation),
    sessionLoginDevices: (userId, sessionIds) => logins().sessionDevices(userId, sessionIds),
    async walletOf(userId) {
      return (await repository().findUser(userId))?.walletAddress ?? null;
    },
    async publicCard(userId) {
      // 只要名字：头像 URL 解析用不到，给个空解析器，不依赖媒体 origin 配置。
      const users = createD1UserRepository(
        usersDb(env, "first-unconstrained"),
        () => "",
        followCountSource(env),
      );
      const [card] = await findPublicUserCards(users, [userId]);
      return card
        ? { displayName: card.displayName, username: card.username, deactivated: card.deactivated }
        : null;
    },
  };
}

/** 收件箱 + 社交设置适配器（social 的 `/server` 门 + SocialInbox DO）；没绑 = null（会话型推送一律不发）。 */
function conversationSource(env: Env): ConversationPushSource | null {
  const inbox = env.SOCIAL_INBOX;
  const social = env.SOCIAL_DB;
  if (!inbox || !social || !env.USER_DB) return null;
  return {
    dmPushTarget: (userId, input) => inbox.getByName(userId).dmPushTarget(input),
    groupPushTarget: (userId, input) => inbox.getByName(userId).groupPushTarget(input),
    groupDigestPushTarget: (userId, input) => inbox.getByName(userId).groupDigestPushTarget(input),
    badgeCount: (userId) => inbox.getByName(userId).badgeCount(),
    takeReadSync: (userId) => inbox.getByName(userId).takeReadSync(),
    async pushPreviewEnabled(userId) {
      const settings = await createD1SocialSettingsRepository(
        social.withSession("first-unconstrained"),
      ).load(userId);
      return settings?.dmPushPreview ?? true;
    },
  };
}

function fillStreamControl(env: Env): FillStreamControl | null {
  const stream = env.NOTIFICATION_STREAM;
  if (!stream) return null;
  return {
    sync: () => stream.getByName(FILL_STREAM_NAME).sync(),
    status: () => stream.getByName(FILL_STREAM_NAME).status(),
  };
}

/** 推送用例（每请求 / 每批次 / 每次 cron 装一份）。 */
export function notificationsRuntime(env: Env): Notifications {
  return createNotifications({
    features: notificationFeatures(env),
    store: () => notificationStore(env),
    users: notificationUsers(env),
    conversations: conversationSource(env),
    expo: createExpoPushGateway(env.EXPO_ACCESS_TOKEN),
    fillStream: fillStreamControl(env),
  });
}

/** fills 订阅的主人（规则在 `loadFillOwners`）；users 库没绑 = 没有主人。 */
export async function fillStreamOwners(env: Env): Promise<FillOwners> {
  const store = notificationStore(env);
  if (!env.USER_DB) return new Map();
  return loadFillOwners(store, notificationUsers(env));
}
