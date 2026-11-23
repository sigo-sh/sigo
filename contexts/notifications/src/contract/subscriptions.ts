import { z } from "zod";

import { defineEndpoint } from "@sigla/contract-kit";

import { PUSH_KINDS } from "./pushKindList";

// 推送订阅 HTTP 端点的线上形状（ADR-0319 §1，SIG-75）。鉴权头不进描述符：开通 = users 会话 Bearer（只用这一次），
// 之后的管理端点只认开通时回的管理凭据 Bearer（ADR-0174 修订）。
//
// 入参是**线形状**：locale 只定长度，「是否受支持的 locale」「token 是否被占」等语义由用例再判（`@sigla/notifications/server`）。

/** 推送订阅面的路径前缀（ADR-0319 §3）。 */
export const NOTIFICATIONS_API_BASE = "/api/notifications/v1";

const pushKindWire = z.enum(PUSH_KINDS);
const subscriptionId = z.uuid();
const expoToken = z
  .string()
  .max(250)
  .regex(/^(?:ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]+\]$/);
const locale = z.string().min(1).max(35);

const EXAMPLE_SUBSCRIPTION_ID = "5b0f6c1a-3d2e-4f7a-9b8c-1a2b3c4d5e6f";
const EXAMPLE_TOKEN = "ExponentPushToken[abcDEF123_-xyz]";
const EXAMPLE_SECRET = "mgmt_Zm9vYmFyYmF6cXV4Zm9vYmFyYmF6cXV4";

/** 开通前的能力探测：公开、不鉴权、不可被共享缓存。 */
export const notificationCapabilitiesEndpoint = defineEndpoint({
  method: "GET",
  path: `${NOTIFICATIONS_API_BASE}/capabilities`,
  request: z.strictObject({}),
  response: z.object({
    enabled: z.boolean(),
    network: z.string().optional(),
    kinds: z.record(z.string(), z.boolean()),
    maxFillsAccounts: z.number().int(),
    maxAccountsPerDevice: z.number().int().optional(),
    maxDevicesPerAccount: z.number().int().optional(),
  }),
  errors: [],
  examples: [
    {
      name: "enabled on testnet",
      request: {},
      response: {
        enabled: true,
        network: "testnet",
        kinds: { fills: true, bot: true, sign: true },
        maxFillsAccounts: 5,
        maxAccountsPerDevice: 10,
        maxDevicesPerAccount: 10,
      },
    },
    {
      name: "disabled (shape floor)",
      request: {},
      response: { enabled: false, kinds: {}, maxFillsAccounts: 5 },
    },
  ],
});

/** 开通订阅：回的管理凭据只在这个响应里出现一次，server 只存哈希。 */
export const openSubscriptionEndpoint = defineEndpoint({
  method: "POST",
  path: `${NOTIFICATIONS_API_BASE}/subscriptions`,
  status: 201,
  request: z.strictObject({
    installationId: z.uuid(),
    token: expoToken,
    locale,
    platform: z.enum(["ios", "android"]),
    kind: pushKindWire,
  }),
  response: z.object({
    subscriptionId,
    kind: pushKindWire,
    managementSecret: z.string().min(1),
  }),
  errors: [
    "notifications unavailable",
    "capacity reached",
    "registration superseded",
    "token in use",
  ],
  examples: [
    {
      name: "open a bot subscription",
      request: {
        installationId: "0e9c1d2b-7a6f-4e5d-8c3b-2a1f0e9d8c7b",
        token: EXAMPLE_TOKEN,
        locale: "en",
        platform: "ios",
        kind: "bot",
      },
      response: {
        subscriptionId: EXAMPLE_SUBSCRIPTION_ID,
        kind: "bot",
        managementSecret: EXAMPLE_SECRET,
      },
    },
  ],
});

/** 订阅详情（管理凭据 Bearer）：fills 订阅在活跃时附带数据源是否在听。 */
export const subscriptionStatusEndpoint = defineEndpoint({
  method: "GET",
  path: `${NOTIFICATIONS_API_BASE}/subscriptions/:id`,
  request: z.strictObject({ id: subscriptionId }),
  response: z.object({
    subscriptionId,
    kind: pushKindWire.optional(),
    active: z.boolean(),
    listening: z.boolean().optional(),
  }),
  errors: ["subscription not found", "invalid subscription credential"],
  examples: [
    {
      name: "active fills subscription",
      request: { id: EXAMPLE_SUBSCRIPTION_ID },
      response: {
        subscriptionId: EXAMPLE_SUBSCRIPTION_ID,
        kind: "fills",
        active: true,
        listening: true,
      },
    },
    {
      name: "revoked (shape floor)",
      request: { id: EXAMPLE_SUBSCRIPTION_ID },
      response: { subscriptionId: EXAMPLE_SUBSCRIPTION_ID, active: false },
    },
  ],
});

/** 撤订（管理凭据 Bearer）：幂等，已撤销的再撤一次仍成功。 */
export const revokeSubscriptionEndpoint = defineEndpoint({
  method: "DELETE",
  path: `${NOTIFICATIONS_API_BASE}/subscriptions/:id`,
  status: 204,
  request: z.strictObject({ id: subscriptionId }),
  response: z.undefined(),
  errors: ["subscription not found", "invalid subscription credential"],
  examples: [{ name: "revoke", request: { id: EXAMPLE_SUBSCRIPTION_ID }, response: undefined }],
});

/** 换 Expo token / 同步 locale（管理凭据 Bearer）：作用于订阅所在设备，至少给一项。 */
export const updateSubscriptionDeviceEndpoint = defineEndpoint({
  method: "POST",
  path: `${NOTIFICATIONS_API_BASE}/subscriptions/:id/device`,
  request: z.strictObject({
    id: subscriptionId,
    token: expoToken.optional(),
    locale: locale.optional(),
  }),
  response: z.object({ subscriptionId, active: z.literal(true) }),
  errors: [
    "subscription not found",
    "invalid subscription credential",
    "subscription revoked",
    "token in use",
  ],
  examples: [
    {
      name: "rotate expo token",
      request: { id: EXAMPLE_SUBSCRIPTION_ID, token: EXAMPLE_TOKEN },
      response: { subscriptionId: EXAMPLE_SUBSCRIPTION_ID, active: true },
    },
    {
      name: "sync locale",
      request: { id: EXAMPLE_SUBSCRIPTION_ID, locale: "zh-CN" },
      response: { subscriptionId: EXAMPLE_SUBSCRIPTION_ID, active: true },
    },
  ],
});

/** 续期 = 换发管理凭据（管理凭据 Bearer；旧凭据立即失效）。 */
export const rotateSubscriptionCredentialEndpoint = defineEndpoint({
  method: "POST",
  path: `${NOTIFICATIONS_API_BASE}/subscriptions/:id/credential`,
  request: z.strictObject({ id: subscriptionId }),
  response: z.object({ subscriptionId, managementSecret: z.string().min(1) }),
  errors: [
    "subscription not found",
    "invalid subscription credential",
    "subscription revoked",
    "subscription changed",
  ],
  examples: [
    {
      name: "rotate",
      request: { id: EXAMPLE_SUBSCRIPTION_ID },
      response: { subscriptionId: EXAMPLE_SUBSCRIPTION_ID, managementSecret: EXAMPLE_SECRET },
    },
  ],
});
