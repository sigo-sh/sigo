import { z } from "zod";

import { defineEndpoint } from "@sigla/contract-kit";
import type {
  routineWebhookAddressSchema} from "@sigla/routines/contract";
import {
  createRoutineInputSchema,
  EXAMPLE_ROUTINE_VIEW,
  routineViewSchema
} from "@sigla/routines/contract";

import { BOT_API_BASE } from "./base";
import { createBotInputSchema, fromTemplateInputSchema, updateBotInputSchema } from "./botInputs";
import {
  approvalViewSchema,
  botViewSchema,
  runViewSchema,
  skillAutoDisabledSchema,
} from "./botViews";

/**
 * bot 增删改、运行详情（SIGLA-1656）、Routine 增删改 + 模板实例化（SIGLA-1660）、Routine webhook 地址与测试来件 / 投递记录
 *（ADR-0305）、确认卡答复（SIGLA-1831），挂在 `/v1`。bot 恒属会话所属所有者：路径里的 id 只在该所有者 DO 里查，查不到一律 404
 *（不区分「不存在」与「别人的」）。入参只描述形状，业务规则由 domain schema / DO 判。
 */

const T = "2026-11-20T00:00:00.000Z";

const BOT_ID = "0f8e2d6a-3b1c-4e5f-9a7b-2c4d6e8f0a1b";

const ROUTINE_ID = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";

const RUN_ID = "2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e";

const APPROVAL_ID = "3c4d5e6f-7a8b-4c9d-8e1f-2a3b4c5d6e7f";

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
} satisfies z.input<typeof runViewSchema>;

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

const botBody = z.object({ bot: botViewSchema });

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

/** 模板实例化另有模型接入不可用（ChatRejectReason 去掉 `service_unavailable`）。 */
const TEMPLATE_ERRORS = [
  ...ROUTINE_WRITE_ERRORS,
  "NO_CREDENTIAL",
  "INVALID_KEY",
  "OUT_OF_CREDIT",
  "ALLOWANCE_EXHAUSTED",
  "HOSTED_UNAVAILABLE",
] as const;

export const EXAMPLE_BOT_VIEW = {
  botId: BOT_ID,
  name: "Scout",
  instructions: "Watch BTC for me.",
  avatar: { shape: "coin", color: "teal" },
  templateKey: null,
  notificationsMuted: false,
  lastMessageAt: null,
  lastMessagePreview: null,
  unread: false,
  createdAt: T,
  updatedAt: T,
} satisfies z.input<typeof botViewSchema>;

/** 先于 `/bots/:botId` 注册。模型接入不可用 → 422（BYOK `INVALID_KEY` / `OUT_OF_CREDIT`，托管额度耗尽 `ALLOWANCE_EXHAUSTED`）。 */
export const createBotFromTemplateEndpoint = defineEndpoint({
  method: "POST",
  path: `${BOT_API_BASE}/bots/from-template`,
  request: fromTemplateInputSchema,
  response: z.object({ bot: botViewSchema, routine: routineViewSchema }),
  status: 201,
  errors: TEMPLATE_ERRORS,
  examples: [
    {
      name: "morning brief",
      request: { templateKey: "morning_brief", timeZone: "Asia/Tokyo" },
      response: {
        bot: { ...EXAMPLE_BOT_VIEW, templateKey: "morning_brief" },
        routine: EXAMPLE_ROUTINE_VIEW,
      },
    },
  ],
});

export const botsEndpoint = defineEndpoint({
  method: "GET",
  path: `${BOT_API_BASE}/bots`,
  request: z.strictObject({}),
  response: z.object({ bots: z.array(botViewSchema) }),
  errors: [],
  examples: [{ name: "one bot", request: {}, response: { bots: [EXAMPLE_BOT_VIEW] } }],
});

export const createBotEndpoint = defineEndpoint({
  method: "POST",
  path: `${BOT_API_BASE}/bots`,
  request: createBotInputSchema,
  response: botBody,
  status: 201,
  errors: [],
  examples: [
    {
      name: "create",
      request: { name: "Scout", instructions: "Watch BTC for me." },
      response: { bot: EXAMPLE_BOT_VIEW },
    },
  ],
});

/** 可改表单三项 + 静音通知（SIGLA-1679）。 */
export const updateBotEndpoint = defineEndpoint({
  method: "PATCH",
  path: `${BOT_API_BASE}/bots/:botId`,
  request: updateBotInputSchema.extend({ botId }),
  response: botBody,
  errors: ["BOT_NOT_FOUND"],
  examples: [
    {
      name: "mute",
      request: { botId: BOT_ID, notificationsMuted: true },
      response: { bot: { ...EXAMPLE_BOT_VIEW, notificationsMuted: true } },
    },
  ],
});

/** 回因可见范围变空被自动停用的 skill（ADR-0307 §3.3），壳据此给站内提示。 */
export const deleteBotEndpoint = defineEndpoint({
  method: "DELETE",
  path: `${BOT_API_BASE}/bots/:botId`,
  request: z.strictObject({ botId }),
  response: z.object({ disabledSkills: z.array(skillAutoDisabledSchema) }),
  errors: ["BOT_NOT_FOUND"],
  examples: [{ name: "delete", request: { botId: BOT_ID }, response: { disabledSkills: [] } }],
});

/** 新到旧，`limit` ≤ 200（缺省 50）。 */
export const runsEndpoint = defineEndpoint({
  method: "GET",
  path: `${BOT_API_BASE}/bots/:botId/runs`,
  request: z.strictObject({ botId, limit: z.exactOptional(z.coerce.number()) }),
  response: z.object({ runs: z.array(runViewSchema) }),
  errors: ["BOT_NOT_FOUND"],
  examples: [
    { name: "recent", request: { botId: BOT_ID, limit: 20 }, response: { runs: [EXAMPLE_RUN] } },
  ],
});

/** 展开运行详情时懒加载（SIGLA-1897）。 */
export const runEndpoint = defineEndpoint({
  method: "GET",
  path: `${BOT_API_BASE}/bots/:botId/runs/:runId`,
  request: z.strictObject({ botId, runId: z.string() }),
  response: z.object({ run: runViewSchema }),
  errors: ["BOT_NOT_FOUND", "RUN_NOT_FOUND"],
  examples: [
    { name: "one run", request: { botId: BOT_ID, runId: RUN_ID }, response: { run: EXAMPLE_RUN } },
  ],
});

/**
 * 答确认卡（SIGLA-1831）：批准即同步执行那份已存的意图、不续跑模型，回包是结算后的审批。已答过 / 已过期 / 不存在 → 409
 * `APPROVAL_NOT_PENDING`；只能在手机上批准的（开实盘，SIGLA-2056）在 web / 桌面上批准 → 403 `PHONE_REQUIRED`。带修改批准：
 * `routine`（Routine 提案「Edit first」）/ `fields`（对外写卡上改过的字段，SIGLA-2394）/ `autoOwn`（批准并让此 bot 自动执行，
 * SIGLA-2395）/ `catalogDescription`（bot 自写 skill 卡上补的目录描述，SIGLA-2490）都只随 `approved: true`；改得不合规 → 400
 * `VALIDATION_ERROR`。批准提议升连接授予而连接缺写 scope → 409 `NEEDS_AUTHORIZATION`（SIGLA-2396）。交易审批归交易执行环境结算
 * → 409 `EXECUTION_AUTHORITY`（客户端改连执行环境，SIG-88 / SIG-89）。
 */
export const answerApprovalEndpoint = defineEndpoint({
  method: "POST",
  path: `${BOT_API_BASE}/bots/:botId/approvals/:approvalId`,
  request: z.strictObject({
    botId,
    approvalId: z.string(),
    approved: z.boolean(),
    routine: z.exactOptional(createRoutineInputSchema),
    fields: z.exactOptional(z.record(z.string(), z.unknown())),
    autoOwn: z.exactOptional(z.literal(true)),
    catalogDescription: z.exactOptional(z.string()),
  }),
  response: z.object({ approval: approvalViewSchema }),
  errors: [
    "BOT_NOT_FOUND",
    "APPROVAL_NOT_PENDING",
    "PHONE_REQUIRED",
    "NEEDS_AUTHORIZATION",
    "EXECUTION_AUTHORITY",
  ],
  examples: [
    {
      name: "deny",
      request: { botId: BOT_ID, approvalId: APPROVAL_ID, approved: false },
      response: {
        approval: {
          approvalId: APPROVAL_ID,
          kind: "venue_write",
          action: "place_order",
          status: "denied",
          deadline: T,
          result: null,
          resolvedAt: T,
        },
      },
    },
  ],
});
