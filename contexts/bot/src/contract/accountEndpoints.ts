import { z } from "zod";

import { defineEndpoint } from "@sigla/contract-kit";

import {
  modelAccessModeSchema,
  modelAccessViewSchema,
  ownerViewSchema,
  quotaViewSchema,
  usageViewSchema,
} from "./accountViews";
import { BOT_API_BASE } from "./base";

/**
 * apps/bot 的所有者级端点（ADR-0319 §1，SIG-228），挂在 `/v1`：Bot tab 进入判定、配额 / 用量、停用 / 恢复 / 删除、模型接入方式、
 * 云电脑、交易策略与 kill switch、聊天 WS 票据。全部要所有者会话（Bearer，传输关注点）；全局暂停时除 `/me` 与删数据外回 503
 * `PAUSED`。入参只描述形状，业务规则由 domain schema / DO 判。错误体恒 `{ error }`（个别带额外字段，见各端点）。
 */

const T = "2026-11-20T00:00:00.000Z";

const ownerBody = z.object({ owner: ownerViewSchema });

export const EXAMPLE_OWNER_VIEW = {
  status: "active",
  purgeAt: null,
  keyFailures: null,
  modelAccess: "hosted",
} satisfies z.input<typeof ownerViewSchema>;

/** `/me` 的回包：全局暂停 / 所有者摘要。 */
export const botAccessSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("paused") }),
  z.object({ status: z.literal("ok"), owner: ownerViewSchema }),
]);

/** Bot tab 进入判定：可用时由所有者 DO 首次建 `owner` 行并刷新 `last_connected_at`；暂停时不碰 DO。 */
export const meEndpoint = defineEndpoint({
  method: "GET",
  path: `${BOT_API_BASE}/me`,
  request: z.strictObject({}),
  response: botAccessSchema,
  errors: [],
  examples: [
    { name: "ok", request: {}, response: { status: "ok", owner: EXAMPLE_OWNER_VIEW } },
    { name: "paused", request: {}, response: { status: "paused" } },
  ],
});

/** 今日（UTC）检索 / 推送配额余量（SIGLA-1663）。 */
export const quotaEndpoint = defineEndpoint({
  method: "GET",
  path: `${BOT_API_BASE}/quota`,
  request: z.strictObject({}),
  response: quotaViewSchema,
  errors: [],
  examples: [
    {
      name: "today",
      request: {},
      response: {
        day: "2026-11-20",
        search: { perDay: 100, used: 3, remaining: 97 },
        push: { perDay: 50, used: 0, remaining: 50 },
      },
    },
  ],
});

/** 按日 × bot 的 token 与约花费（UTC 日 `YYYY-MM-DD`，闭区间；缺省含今天的近 7 日、跨度 ≤ 90 天，SIGLA-1665）。 */
export const usageEndpoint = defineEndpoint({
  method: "GET",
  path: `${BOT_API_BASE}/usage`,
  request: z.strictObject({ from: z.exactOptional(z.string()), to: z.exactOptional(z.string()) }),
  response: usageViewSchema,
  errors: ["INVALID_DAY", "INVALID_RANGE", "RANGE_TOO_LONG"],
  examples: [
    {
      name: "default window",
      request: {},
      response: {
        from: "2026-11-14",
        to: "2026-11-20",
        buckets: [],
        totals: {
          runs: 0,
          inputTokens: 0,
          outputTokens: 0,
          cachedTokens: 0,
          costEstimateUsd: "0",
          unpricedRuns: 0,
          compactions: 0,
          unpricedCompactions: 0,
          planRuns: 0,
          planAllowanceUsd: "0",
        },
      },
    },
  ],
});

/** 停用（已停用则原样返回）。 */
export const stopOwnerEndpoint = defineEndpoint({
  method: "POST",
  path: `${BOT_API_BASE}/owner/stop`,
  request: z.strictObject({}),
  response: ownerBody,
  errors: [],
  examples: [
    {
      name: "stop",
      request: {},
      response: { owner: { ...EXAMPLE_OWNER_VIEW, status: "stopped", purgeAt: T } },
    },
  ],
});

/** 恢复；开着的 Routine（跨 bot 合计）超上限 → 409 `ACTIVE_ROUTINE_LIMIT`，错误体另带 `mustDisable`（需关闭数）。 */
export const resumeOwnerEndpoint = defineEndpoint({
  method: "POST",
  path: `${BOT_API_BASE}/owner/resume`,
  request: z.strictObject({}),
  response: ownerBody,
  errors: ["ACTIVE_ROUTINE_LIMIT"],
  examples: [{ name: "resume", request: {}, response: { owner: EXAMPLE_OWNER_VIEW } }],
});

/** 立即硬删全部 Bot 数据（二次确认在客户端；只在手机，非手机 403 `PHONE_REQUIRED`；不受全局暂停限制）。 */
export const deleteOwnerDataEndpoint = defineEndpoint({
  method: "DELETE",
  path: `${BOT_API_BASE}/owner/data`,
  request: z.strictObject({}),
  response: z.undefined(),
  status: 204,
  errors: ["PHONE_REQUIRED"],
  examples: [{ name: "delete", request: {}, response: undefined }],
});

/**
 * 聊天 WS 的一次性票据（≤ 60 s、绑 user_id + bot）：`GET /v1/ws?bot=&ticket=` 升级时带上。长 token 永不进 URL。
 * bot 不存在 → 404 `BOT_NOT_FOUND`；会话端不能聊天 → 403 `PHONE_REQUIRED`。
 */
export const wsTicketEndpoint = defineEndpoint({
  method: "POST",
  path: `${BOT_API_BASE}/ws-ticket`,
  request: z.strictObject({ bot: z.string() }),
  response: z.object({ ticket: z.string() }),
  status: 201,
  errors: ["BOT_NOT_FOUND", "PHONE_REQUIRED"],
  examples: [
    {
      name: "issue",
      request: { bot: "0f8e2d6a-3b1c-4e5f-9a7b-2c4d6e8f0a1b" },
      response: { ticket: "7a2e4b1c-9d3f-4e5a-8b6c-1d2e3f4a5b6c.raw.mac" },
    },
  ],
});

const EXAMPLE_MODEL_ACCESS = {
  mode: "hosted",
  hostedUnavailable: false,
  usage: {
    usedRatio: "0.2",
    exhausted: false,
    resetsAt: T,
    routinesPausedUntil: null,
    starterExpiresAt: null,
    history: [{ day: "2026-11-19", usedRatio: "0.5" }],
    computerRunSecondsToday: null,
  },
} satisfies z.input<typeof modelAccessViewSchema>;

/** 模型接入方式 + 平台额度的已用比例、重置时刻与近 7 日每日已用比例（ADR-0239 §3 / §10）。不含美元数、provider、模型 id。 */
export const modelAccessEndpoint = defineEndpoint({
  method: "GET",
  path: `${BOT_API_BASE}/model-access`,
  request: z.strictObject({}),
  response: modelAccessViewSchema,
  errors: [],
  examples: [{ name: "hosted", request: {}, response: EXAMPLE_MODEL_ACCESS }],
});

/** 显式切换方式（SIGLA-1948），凭证不动；没有凭证切 `byok` → 409 `NO_CREDENTIAL`。 */
export const setModelAccessEndpoint = defineEndpoint({
  method: "PUT",
  path: `${BOT_API_BASE}/model-access`,
  request: z.strictObject({ mode: modelAccessModeSchema }),
  response: modelAccessViewSchema,
  errors: ["NO_CREDENTIAL"],
  examples: [
    { name: "back to hosted", request: { mode: "hosted" }, response: EXAMPLE_MODEL_ACCESS },
  ],
});
