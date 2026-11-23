import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";

import { mountEndpoint } from "@sigla/contract-kit/hono";
import {
  notificationCapabilitiesEndpoint,
  NOTIFICATIONS_API_BASE,
  openSubscriptionEndpoint,
  revokeSubscriptionEndpoint,
  rotateSubscriptionCredentialEndpoint,
  subscriptionStatusEndpoint,
  updateSubscriptionDeviceEndpoint,
} from "@sigla/notifications/contract";
import {
  availableKinds,
  MAX_ACCOUNTS_PER_DEVICE,
  MAX_DEVICES_PER_ACCOUNT,
  MAX_FILLS_ACCOUNTS,
  NotificationError,
  type SubscriptionHandle,
} from "@sigla/notifications/server";
import { reportError } from "@sigla/observability/cloudflare";

import type { ServerEnv } from "../../bindings";
import { json } from "../../http";
import { userIp, userRateLimit } from "../users/userHttp";
import {
  notificationDbUnbound,
  notificationFeatures,
  notificationsRuntime,
} from "./notificationsServer";

// 推送端点的 Hono 挂载（SIG-126）：解析 → 一次用例调用（`@sigla/notifications/server`）→ 错误映射。

export const notificationRoutes = new Hono<ServerEnv>();
notificationRoutes.use("*", async (c, next) => {
  await next();
  c.header("Cache-Control", "no-store");
});
notificationRoutes.use(
  "*",
  bodyLimit({ maxSize: 8192, onError: () => json({ error: "request too large" }, 413) }),
);
notificationRoutes.onError((error) => {
  if (error instanceof NotificationError) return json({ error: error.message }, error.status);
  if (error instanceof HTTPException) return json({ error: error.message }, error.status);
  if (error instanceof SyntaxError) return json({ error: "invalid notification request" }, 400);
  console.error(JSON.stringify({ event: "notification_api_failed" }));
  reportError(error);
  return json({ error: "notification service unavailable" }, 503);
});
function bearer(value: string | undefined): string | undefined {
  return value?.startsWith("Bearer ") ? value.slice(7) : undefined;
}

const mount = { base: NOTIFICATIONS_API_BASE } as const;

mountEndpoint(
  notificationRoutes,
  notificationCapabilitiesEndpoint,
  (_input, c) => {
    const features = notificationFeatures(c.env);
    return {
      enabled: features.enabled,
      network: c.env.NOTIFICATIONS_NETWORK,
      kinds: availableKinds(features),
      maxFillsAccounts: MAX_FILLS_ACCOUNTS,
      maxAccountsPerDevice: MAX_ACCOUNTS_PER_DEVICE,
      maxDevicesPerAccount: MAX_DEVICES_PER_ACCOUNT,
    };
  },
  mount,
);

mountEndpoint(
  notificationRoutes,
  openSubscriptionEndpoint,
  async (input, c) => {
    notificationDbUnbound(c.env);
    const notifications = notificationsRuntime(c.env);
    if (!notifications.features.enabled)
      throw new NotificationError(503, "notifications unavailable");
    await userRateLimit(c.env.USER_LIMIT_30, `push-open-ip:${userIp(c.req.raw.headers)}`);
    return notifications.subscriptions.openRequest(
      input,
      bearer(c.req.header("Authorization")),
      c.get("nowMs"),
      (task) => c.executionCtx.waitUntil(task),
    );
  },
  mount,
);

/**
 * 管理端点只认这条订阅的管理凭据（Bearer），不认 users 会话。凭据在 `before` 里先验、再读体与解析入参
 * （SIG-77 收口：未认证的坏请求不再先拿到 400 入参形状）；验过的订阅按请求缓存，handler 经 `managedOf` 取。
 */
const managedSubscriptions = new WeakMap<Request, SubscriptionHandle>();

async function requireManaged(c: Context<ServerEnv>): Promise<void> {
  const id = c.req.param("id");
  if (id === undefined) throw new Error("notification management endpoint mounted without :id");
  const { subscriptions } = notificationsRuntime(c.env);
  await userRateLimit(c.env.USER_LIMIT_30, `push-manage:${id}`);
  managedSubscriptions.set(
    c.req.raw,
    await subscriptions.authenticate(id, bearer(c.req.header("Authorization"))),
  );
}

/** `requireManaged` 验过的订阅；端点没挂 `before` 是挂载写错了（编程错误，直接抛）。 */
function managedOf(c: Context<ServerEnv>): SubscriptionHandle {
  const subscription = managedSubscriptions.get(c.req.raw);
  if (subscription === undefined)
    throw new Error("notification management endpoint mounted without requireManaged");
  return subscription;
}

const managedMount = { ...mount, before: requireManaged } as const;

mountEndpoint(
  notificationRoutes,
  subscriptionStatusEndpoint,
  async (_input, c) => {
    const subscription = managedOf(c);
    return notificationsRuntime(c.env).subscriptions.status(subscription);
  },
  managedMount,
);

mountEndpoint(
  notificationRoutes,
  revokeSubscriptionEndpoint,
  async (_input, c) => {
    const subscription = managedOf(c);
    await notificationsRuntime(c.env).subscriptions.revoke(subscription, c.get("nowMs"), (task) =>
      c.executionCtx.waitUntil(task),
    );
    return undefined;
  },
  managedMount,
);

mountEndpoint(
  notificationRoutes,
  updateSubscriptionDeviceEndpoint,
  async (input, c) => {
    const subscription = managedOf(c);
    const { id: _id, ...update } = input;
    return notificationsRuntime(c.env).subscriptions.updateDevice(
      subscription,
      update,
      c.get("nowMs"),
    );
  },
  managedMount,
);

mountEndpoint(
  notificationRoutes,
  rotateSubscriptionCredentialEndpoint,
  async (_input, c) => {
    const subscription = managedOf(c);
    return notificationsRuntime(c.env).subscriptions.rotateCredential(subscription);
  },
  managedMount,
);
