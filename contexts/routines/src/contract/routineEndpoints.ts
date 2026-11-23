import { z } from "zod";

import { defineEndpoint } from "@sigla/contract-kit";

import { API_BASE } from "./base";
import { createRoutineInputSchema, updateRoutineInputSchema } from "./routineInputs";
import {
  routineDetailViewSchema,
  routineViewSchema,
  routineWebhookAddressSchema,
  webhookDeliveryViewSchema,
  type routineRunViewSchema,
} from "./routineViews";

/**
 * bot 增删改、运行详情（SIGLA-1656）、Routine 增删改 + 模板实例化（SIGLA-1660）、Routine webhook 地址与测试来件 / 投递记录
 *（ADR-0305）、确认卡答复（SIGLA-1831），挂在 `/v1`。bot 恒属会话所属所有者：路径里的 id 只在该所有者 DO 里查，查不到一律 404
 *（不区分「不存在」与「别人的」）。入参只描述形状，业务规则由 domain schema / DO 判。
 */

const T = "2026-11-20T00:00:00.000Z";

const BOT_ID = "0f8e2d6a-3b1c-4e5f-9a7b-2c4d6e8f0a1b";

const ROUTINE_ID = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";

const RUN_ID = "2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e";

const DELIVERY_ID = "4d5e6f7a-8b9c-4dae-9f2a-3b4c5d6e7f80";

const routineId = z.string();

const EXAMPLE_RUN = {
  runId: RUN_ID,
  source: "user",
  routineId: null,
  status: "succeeded",
  failureReason: null,
  startedAt: T,
  finishedAt: T,
  modelSlot: "chat",
  provider: null,
  modelId: null,
  inputTokens: 1200,
  outputTokens: 80,
  cachedTokens: 1000,
  costEstimateUsd: null,
  planAllowanceUsd: null,
  toolCallCount: 1,
  searchCount: 0,
  readUntrusted: false,
  toolCalls: [
    { seq: 0, tool: "hl__positions", ok: true, errorCode: null, durationMs: 120, sourceUrls: null },
  ],
  hits: null,
  firstMessageId: "m-1",
  lastMessageId: "m-2",
} satisfies z.input<typeof routineRunViewSchema>;

const EXAMPLE_WEBHOOK = {
  hasAddress: false,
  keyVersion: null,
  last4: null,
  createdAt: null,
  lastDeliveryAt: null,
  todayNotices: [],
} satisfies z.input<typeof routineWebhookAddressSchema>["webhook"];

const SCHEDULE = {
  type: "schedule",
  v: 1,
  cadence: "daily",
  time: "08:00",
  tz: "Asia/Tokyo",
} as const;

const botId = z.string();

const routineBody = z.object({ routine: routineViewSchema });

const routinePath = `${API_BASE}/bots/:botId/routines/:routineId` as const;

/**
 * Routine 写入被拒：不存在 404、开着的到上限 409、校验币种时 HL meta 读不到 503、webhook Routine 的自动下单放宽不在手机上 403、
 * 间隔过短 / 币不在主 DEX / 没有可用凭证 422（错误码 = 原因码大写）。
 */
const ROUTINE_WRITE_ERRORS = [
  "BOT_NOT_FOUND",
  "ROUTINE_NOT_FOUND",
  "ACTIVE_ROUTINE_LIMIT",
  "MARKET_DATA_UNAVAILABLE",
  "PHONE_REQUIRED",
  "INTERVAL_TOO_SHORT",
  "UNKNOWN_COIN",
  "DESKTOP_NODE_NOT_FOUND",
  "CONNECTION_UNAVAILABLE",
  "SKILL_REF_UNAVAILABLE",
  "SKILL_REF_UNTRUSTED",
] as const;

export const EXAMPLE_ROUTINE_VIEW = {
  routineId: ROUTINE_ID,
  botId: BOT_ID,
  name: "Morning brief",
  task: "Summarize my positions.",
  trigger: SCHEDULE,
  modelSlot: "chat",
  enabled: true,
  blocker: null,
  nextFireAt: T,
  lastRun: null,
  lastCheckedAt: null,
  lastError: null,
  checkUnavailable: false,
  autoTrade: null,
  taskUntrusted: false,
  desktopNodeId: null,
  webhook: EXAMPLE_WEBHOOK,
  createdAt: T,
  updatedAt: T,
} satisfies z.input<typeof routineViewSchema>;

export const routinesEndpoint = defineEndpoint({
  method: "GET",
  path: `${API_BASE}/bots/:botId/routines`,
  request: z.strictObject({ botId }),
  response: z.object({ routines: z.array(routineViewSchema) }),
  errors: ["BOT_NOT_FOUND"],
  examples: [
    { name: "one", request: { botId: BOT_ID }, response: { routines: [EXAMPLE_ROUTINE_VIEW] } },
  ],
});

export const createRoutineEndpoint = defineEndpoint({
  method: "POST",
  path: `${API_BASE}/bots/:botId/routines`,
  request: createRoutineInputSchema.extend({ botId }),
  response: routineBody,
  status: 201,
  errors: ROUTINE_WRITE_ERRORS,
  examples: [
    {
      name: "daily schedule",
      request: {
        botId: BOT_ID,
        name: "Morning brief",
        task: "Summarize my positions.",
        trigger: SCHEDULE,
      },
      response: { routine: EXAMPLE_ROUTINE_VIEW },
    },
  ],
});

/** 最近 20 个 Run（新到旧）。 */
export const routineDetailEndpoint = defineEndpoint({
  method: "GET",
  path: routinePath,
  request: z.strictObject({ botId, routineId }),
  response: routineDetailViewSchema,
  errors: ["ROUTINE_NOT_FOUND"],
  examples: [
    {
      name: "detail",
      request: { botId: BOT_ID, routineId: ROUTINE_ID },
      response: { routine: EXAMPLE_ROUTINE_VIEW, runs: [EXAMPLE_RUN] },
    },
  ],
});

export const updateRoutineEndpoint = defineEndpoint({
  method: "PATCH",
  path: routinePath,
  request: updateRoutineInputSchema.extend({ botId, routineId }),
  response: routineBody,
  errors: ROUTINE_WRITE_ERRORS,
  examples: [
    {
      name: "pause",
      request: { botId: BOT_ID, routineId: ROUTINE_ID, enabled: false },
      response: { routine: { ...EXAMPLE_ROUTINE_VIEW, enabled: false } },
    },
  ],
});

export const deleteRoutineEndpoint = defineEndpoint({
  method: "DELETE",
  path: routinePath,
  request: z.strictObject({ botId, routineId }),
  response: z.undefined(),
  status: 204,
  errors: ["ROUTINE_NOT_FOUND"],
  examples: [
    { name: "delete", request: { botId: BOT_ID, routineId: ROUTINE_ID }, response: undefined },
  ],
});

/**
 * 「生成地址」（SIGLA-2439，ADR-0305 §3）：签发 = 轮换，旧地址立即失效；完整 URL 只在这次回执里（凭据，不缓存）。触发器不是
 * webhook → 409 `NOT_WEBHOOK`；本环境没配 hooks 入口 → 503 `WEBHOOK_UNAVAILABLE`。
 */
export const generateWebhookEndpoint = defineEndpoint({
  method: "POST",
  path: `${routinePath}/webhook`,
  request: z.strictObject({ botId, routineId }),
  response: routineWebhookAddressSchema,
  status: 201,
  errors: ["ROUTINE_NOT_FOUND", "NOT_WEBHOOK", "WEBHOOK_UNAVAILABLE"],
  examples: [
    {
      name: "generate",
      request: { botId: BOT_ID, routineId: ROUTINE_ID },
      response: {
        url: "https://hooks.testnet.sigla.pro/v1/r/token",
        webhook: {
          ...EXAMPLE_WEBHOOK,
          hasAddress: true,
          keyVersion: 1,
          last4: "ab12",
          createdAt: T,
        },
      },
    },
  ],
});

/** 「撤销地址」：只作废不签发。 */
export const revokeWebhookEndpoint = defineEndpoint({
  method: "DELETE",
  path: `${routinePath}/webhook`,
  request: z.strictObject({ botId, routineId }),
  response: z.undefined(),
  status: 204,
  errors: ["ROUTINE_NOT_FOUND"],
  examples: [
    { name: "revoke", request: { botId: BOT_ID, routineId: ROUTINE_ID }, response: undefined },
  ],
});

/**
 * 「发一条测试来件」（SIGLA-2441，ADR-0305 §11）：已登录会话模拟一封标为测试的来件，不经公网入口；结局与 hooks 入口同口径——
 * 202 受理 `{ deliveryId, runId }` 或窗口内重复 `{ deliveryId, duplicate: true, runId | outcome }`（成功码由契约固定为 202）；
 * 409 `ROUTINE_INACTIVE`（带 `reason`）/ 422 `SIGNAL_STALE` / 429 `DAILY_LIMIT` · `ROUTINE_BUSY`（带 `deliveryId`、`Retry-After`）。
 */
export const testWebhookDeliveryEndpoint = defineEndpoint({
  method: "POST",
  path: `${routinePath}/webhook/test`,
  request: z.strictObject({ botId, routineId }),
  response: z.union([
    z.object({
      deliveryId: z.string(),
      runId: z.string(),
      duplicate: z.exactOptional(z.literal(true)),
    }),
    z.object({
      deliveryId: z.string(),
      duplicate: z.literal(true),
      outcome: webhookDeliveryViewSchema.shape.outcome,
    }),
  ]),
  status: 202,
  errors: [
    "ROUTINE_NOT_FOUND",
    "NOT_WEBHOOK",
    "ROUTINE_INACTIVE",
    "SIGNAL_STALE",
    "DAILY_LIMIT",
    "ROUTINE_BUSY",
  ],
  examples: [
    {
      name: "accepted",
      request: { botId: BOT_ID, routineId: ROUTINE_ID },
      response: { deliveryId: DELIVERY_ID, runId: RUN_ID },
    },
    {
      name: "duplicate of a stale one",
      request: { botId: BOT_ID, routineId: ROUTINE_ID },
      response: { deliveryId: DELIVERY_ID, duplicate: true, outcome: "stale" },
    },
  ],
});

/** 投递记录（ADR-0305 §11）：新的在前、至多 200 条；脱敏原文与来源 IP 只给本人（不缓存）。 */
export const webhookDeliveriesEndpoint = defineEndpoint({
  method: "GET",
  path: `${routinePath}/webhook/deliveries`,
  request: z.strictObject({ botId, routineId }),
  response: z.object({ deliveries: z.array(webhookDeliveryViewSchema) }),
  errors: ["ROUTINE_NOT_FOUND"],
  examples: [
    {
      name: "none",
      request: { botId: BOT_ID, routineId: ROUTINE_ID },
      response: { deliveries: [] },
    },
  ],
});
