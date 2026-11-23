import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";

import {
  answerApprovalEndpoint,
  botsEndpoint,
  createBotEndpoint,
  createBotFromTemplateEndpoint,
  deleteBotEndpoint,
  runEndpoint,
  runsEndpoint,
  updateBotEndpoint,
} from "@sigla/bot/contract";
import {
  APPROVAL_NOT_PENDING,
  CreateBotRequestSchema,
  RUN_LIST_MAX_LIMIT,
  UpdateBotRequestSchema,
} from "@sigla/bot/server";
import { mountEndpoint } from "@sigla/contract-kit/hono";
import {
  createRoutineEndpoint,
  deleteRoutineEndpoint,
  generateWebhookEndpoint,
  revokeWebhookEndpoint,
  routineDetailEndpoint,
  routinesEndpoint,
  testWebhookDeliveryEndpoint,
  updateRoutineEndpoint,
  webhookDeliveriesEndpoint,
} from "@sigla/routines/contract";
import {
  CreateRoutineRequestSchema,
  UpdateRoutineRequestSchema,
  WEBHOOK_RETRY_AFTER_SEC,
  webhookDuplicateBody,
  type RoutineWriteResult,
} from "@sigla/routines/server";

import type { BotEnv } from "../app";
import { domainInput, HttpError } from "../http";
import {
  FromTemplateRequestSchema,
  type TemplateInstantiationError,
} from "../owner/templateInstantiation";
import { capable, open, ownerStub } from "./session";

// bot 增删改与线程的运行详情（SIGLA-1656）；Routine 增删改 + 模板实例化（SIGLA-1660）。bot 恒属会话所属所有者：路径里的 botId 只在该所有者 DO 里查，
// 查不到一律 404（不区分「不存在」与「别人的」）。

/** 服务端生成的 UUID（bot_id / routine_id / run_id / approval_id）：只放行 UUID 形状，防路径注入。 */
const ID_PATTERN = /^[0-9a-f-]{36}$/;

// `routine` = 「Edit first」带修改批准（SIGLA-1841）：只能随 approved: true，且只认 Routine 提案。
// `fields` = 对外写卡上改过的字段（SIGLA-2394，ADR-0290 §6）：同样只随 approved: true；哪些字段可改、改完合不合规由 DO 按清单判。
// `autoOwn` = 「批准并让此 bot 自动执行」（SIGLA-2395，ADR-0290 §6）：只随 approved: true；卡能不能这样答由 DO 按存下的卡判。
// `catalogDescription` = bot 自写 skill 卡上补的目录描述（SIGLA-2490，ADR-0307 §8）：同样只随 approved: true，不合规 → 400。
const ApprovalAnswerRequestSchema = z
  .strictObject({
    approved: z.boolean(),
    routine: CreateRoutineRequestSchema.optional(),
    fields: z.record(z.string().max(64), z.unknown()).optional(),
    autoOwn: z.literal(true).optional(),
    // bot 自写 skill 卡上补的目录描述（SIGLA-2490）：只随 approved: true；规范化与「只认 save_skill 卡」由 DO 判
    catalogDescription: z.string().max(4096).optional(),
  })
  .refine(
    (body) =>
      (body.routine === undefined &&
        body.fields === undefined &&
        body.autoOwn === undefined &&
        body.catalogDescription === undefined) ||
      body.approved,
    { message: "edits require approved" },
  )
  .refine((body) => body.routine === undefined || body.fields === undefined, {
    message: "routine and fields are exclusive",
  });
const RunListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(RUN_LIST_MAX_LIMIT).default(50),
});

function idOf(id: string, notFound: string): string {
  if (!ID_PATTERN.test(id)) throw new HTTPException(404, { message: notFound });
  return id;
}

const botIdOf = (botId: string) => idOf(botId, "BOT_NOT_FOUND");
const routineIdOf = (routineId: string) => idOf(routineId, "ROUTINE_NOT_FOUND");

/**
 * 写入被拒的 HTTP 映射：不存在 404、开着的到上限 409、校验币种时 HL meta 读不到 503、webhook Routine 的自动下单放宽不在手机上 403、
 * 间隔过短 / 币不在主 DEX / 没有可用凭证 422（错误码 = 原因码大写）。
 */
function writeRejected(error: TemplateInstantiationError): never {
  const status =
    error === "routine_not_found"
      ? 404
      : error === "active_routine_limit"
        ? 409
        : error === "market_data_unavailable"
          ? 503
          : 422;
  throw new HTTPException(status, { message: error.toUpperCase() });
}

function routineOrThrow(result: RoutineWriteResult) {
  if (!result.ok) writeRejected(result.error);
  return result.routine;
}

export const botRoutes = new Hono<BotEnv>();

/** 201 `{ bot, routine }`。先于 `/bots/:botId` 注册。 */
mountEndpoint(
  botRoutes,
  createBotFromTemplateEndpoint,
  async (input, c) => {
    const { owner, stub } = ownerStub(c);
    const result = await stub
      .bots()
      .createBotFromTemplate(owner, domainInput(FromTemplateRequestSchema, input));
    if (!result.ok) writeRejected(result.error);
    return { bot: result.bot, routine: result.routine };
  },
  open,
);

mountEndpoint(
  botRoutes,
  botsEndpoint,
  async (_input, c) => {
    const { owner, stub } = ownerStub(c);
    return { bots: await stub.bots().listBots(owner) };
  },
  open,
);

/** `{ name, instructions, avatar? }` → 201 `{ bot }`。 */
mountEndpoint(
  botRoutes,
  createBotEndpoint,
  async (input, c) => {
    const { owner, stub } = ownerStub(c);
    return { bot: await stub.bots().createBot(owner, domainInput(CreateBotRequestSchema, input)) };
  },
  open,
);

/** `{ name?, instructions?, avatar?, notificationsMuted? }` → `{ bot }`。 */
mountEndpoint(
  botRoutes,
  updateBotEndpoint,
  async ({ botId, ...patch }, c) => {
    const { owner, stub } = ownerStub(c);
    const bot = await stub
      .bots()
      .updateBot(owner, botIdOf(botId), domainInput(UpdateBotRequestSchema, patch));
    if (bot === null) throw new HTTPException(404, { message: "BOT_NOT_FOUND" });
    return { bot };
  },
  open,
);

/** `{ disabledSkills }`：因可见范围变空被自动停用的 skill（ADR-0307 §3.3），壳据此给站内提示。 */
mountEndpoint(
  botRoutes,
  deleteBotEndpoint,
  async ({ botId }, c) => {
    const { owner, stub } = ownerStub(c);
    const disabledSkills = await stub.bots().deleteBot(owner, botIdOf(botId));
    if (disabledSkills === null) throw new HTTPException(404, { message: "BOT_NOT_FOUND" });
    return { disabledSkills };
  },
  open,
);

/** `{ runs }`（新到旧，≤ 200）。 */
mountEndpoint(
  botRoutes,
  runsEndpoint,
  async ({ botId, limit }, c) => {
    const { owner, stub } = ownerStub(c);
    const id = botIdOf(botId);
    const query = domainInput(RunListQuerySchema, { limit });
    const runs = await stub.runs().listRuns(owner, id, query.limit);
    if (runs === null) throw new HTTPException(404, { message: "BOT_NOT_FOUND" });
    return { runs };
  },
  open,
);

/** `{ run }`：展开运行详情时懒加载（SIGLA-1897）。 */
mountEndpoint(
  botRoutes,
  runEndpoint,
  async ({ botId, runId }, c) => {
    const { owner, stub } = ownerStub(c);
    const run = await stub.runs().getRun(owner, botIdOf(botId), idOf(runId, "RUN_NOT_FOUND"));
    if (run === "bot_not_found") throw new HTTPException(404, { message: "BOT_NOT_FOUND" });
    if (run === "run_not_found") throw new HTTPException(404, { message: "RUN_NOT_FOUND" });
    return { run };
  },
  open,
);

mountEndpoint(
  botRoutes,
  routinesEndpoint,
  async ({ botId }, c) => {
    const { owner, stub } = ownerStub(c);
    const routines = await stub.routines().listRoutines(owner, botIdOf(botId));
    if (routines === null) throw new HTTPException(404, { message: "BOT_NOT_FOUND" });
    return { routines };
  },
  open,
);

/** `{ name, task, trigger, modelSlot?, enabled? }` → 201 `{ routine }`。 */
mountEndpoint(
  botRoutes,
  createRoutineEndpoint,
  async ({ botId, ...input }, c) => {
    const { owner, stub } = ownerStub(c);
    const id = botIdOf(botId);
    const result = await stub
      .routines()
      .createRoutine(owner, id, domainInput(CreateRoutineRequestSchema, input));
    if (result === null) throw new HTTPException(404, { message: "BOT_NOT_FOUND" });
    return { routine: routineOrThrow(result) };
  },
  open,
);

/** `{ routine, runs }`（最近 20 个 Run，新到旧）。 */
mountEndpoint(
  botRoutes,
  routineDetailEndpoint,
  async ({ botId, routineId }, c) => {
    const { owner, stub } = ownerStub(c);
    const detail = await stub
      .routines()
      .routineDetail(owner, botIdOf(botId), routineIdOf(routineId));
    if (detail === null) throw new HTTPException(404, { message: "ROUTINE_NOT_FOUND" });
    return detail;
  },
  open,
);

mountEndpoint(
  botRoutes,
  updateRoutineEndpoint,
  async ({ botId, routineId, ...patch }, c) => {
    const { owner, stub } = ownerStub(c);
    const ids = [botIdOf(botId), routineIdOf(routineId)] as const;
    const parsed = domainInput(UpdateRoutineRequestSchema, patch);
    return { routine: routineOrThrow(await stub.routines().updateRoutine(owner, ...ids, parsed)) };
  },
  open,
);

mountEndpoint(
  botRoutes,
  deleteRoutineEndpoint,
  async ({ botId, routineId }, c) => {
    const { owner, stub } = ownerStub(c);
    if (!(await stub.routines().deleteRoutine(owner, botIdOf(botId), routineIdOf(routineId))))
      throw new HTTPException(404, { message: "ROUTINE_NOT_FOUND" });
    return undefined;
  },
  open,
);

/**
 * 201 `{ url, webhook }`：「生成地址」（SIGLA-2439，ADR-0305 §3）。签发 = 轮换，旧地址立即失效；完整 URL 只在这次回执里。触发器
 * 不是 webhook → 409 `NOT_WEBHOOK`；本环境没配 hooks 入口 → 503 `WEBHOOK_UNAVAILABLE`。
 */
mountEndpoint(
  botRoutes,
  generateWebhookEndpoint,
  async ({ botId, routineId }, c) => {
    const { owner, stub } = ownerStub(c);
    const result = await stub
      .routines()
      .generateWebhookAddress(owner, botIdOf(botId), routineIdOf(routineId));
    if (result === "unavailable") throw new HTTPException(503, { message: "WEBHOOK_UNAVAILABLE" });
    if (!result.ok) {
      throw new HTTPException(result.error === "not_webhook" ? 409 : 404, {
        message: result.error === "not_webhook" ? "NOT_WEBHOOK" : "ROUTINE_NOT_FOUND",
      });
    }
    // 完整地址是凭据：不缓存
    c.header("Cache-Control", "no-store");
    return result.address;
  },
  open,
);

/** 204：「撤销地址」，只作废不签发。 */
mountEndpoint(
  botRoutes,
  revokeWebhookEndpoint,
  async ({ botId, routineId }, c) => {
    const { owner, stub } = ownerStub(c);
    if (
      !(await stub.routines().revokeWebhookAddress(owner, botIdOf(botId), routineIdOf(routineId)))
    )
      throw new HTTPException(404, { message: "ROUTINE_NOT_FOUND" });
    return undefined;
  },
  open,
);

/**
 * 「发一条测试来件」（SIGLA-2441，ADR-0305 §11）：已登录会话模拟一封标为测试的来件，不经公网入口；结局与 hooks 入口同口径——
 * 202 `{ deliveryId, runId }` / 重复 `{ deliveryId, duplicate, … }`（同为 202）/ 409 `ROUTINE_INACTIVE` + reason / 422
 * `SIGNAL_STALE` / 429。触发器不是 webhook → 409 `NOT_WEBHOOK`；Routine 不存在 → 404。
 */
mountEndpoint(
  botRoutes,
  testWebhookDeliveryEndpoint,
  async ({ botId, routineId }, c) => {
    const { owner, stub } = ownerStub(c);
    const outcome = await stub
      .routines()
      .sendTestWebhookDelivery(owner, botIdOf(botId), routineIdOf(routineId));
    switch (outcome.kind) {
      // 测试来件不查令牌：只有收件期间 Routine 被删 / 改离 webhook 才到 `not_found`
      case "routine_not_found":
      case "not_found":
        throw new HTTPException(404, { message: "ROUTINE_NOT_FOUND" });
      case "not_webhook":
        throw new HTTPException(409, { message: "NOT_WEBHOOK" });
      case "inactive":
        throw new HttpError(409, "ROUTINE_INACTIVE", { reason: outcome.reason });
      case "stale":
        throw new HttpError(422, "SIGNAL_STALE", { deliveryId: outcome.deliveryId });
      case "duplicate":
        return webhookDuplicateBody(outcome);
      case "daily_limit":
        c.header("retry-after", String(outcome.retryAfterSec));
        throw new HttpError(429, "DAILY_LIMIT", { deliveryId: outcome.deliveryId });
      case "busy":
        c.header("retry-after", String(WEBHOOK_RETRY_AFTER_SEC));
        throw new HttpError(429, "ROUTINE_BUSY", { deliveryId: outcome.deliveryId });
      case "accepted":
        return { deliveryId: outcome.deliveryId, runId: outcome.runId };
    }
  },
  open,
);

/** 200 `{ deliveries }`：投递记录（ADR-0305 §11），新的在前、至多 200 条。 */
mountEndpoint(
  botRoutes,
  webhookDeliveriesEndpoint,
  async ({ botId, routineId }, c) => {
    const { owner, stub } = ownerStub(c);
    const deliveries = await stub
      .routines()
      .listWebhookDeliveries(owner, botIdOf(botId), routineIdOf(routineId));
    if (deliveries === null) throw new HTTPException(404, { message: "ROUTINE_NOT_FOUND" });
    // 脱敏原文与来源 IP 只给本人：不进共享缓存
    c.header("Cache-Control", "no-store");
    return { deliveries };
  },
  open,
);

/**
 * `{ approved }` → 200 `{ approval }`：答确认卡（SIGLA-1831）。批准即同步执行那份已存的意图、不续跑模型，回包是结算后的审批；回执
 * 另经 WS 推进线程。已答过 / 已过期 / 不存在 → 409 `APPROVAL_NOT_PENDING`；只能在手机上批准的（开实盘，SIGLA-2056）在 web / 桌面上
 * 批准 → 403 `PHONE_REQUIRED`，卡仍待确认。对外写可带 `fields` 带修改批准，改的不是可编辑字段 / 改完不合规 → 400
 * `VALIDATION_ERROR`。`autoOwn: true` = 批准并把该 bot 对这个连接的确认方式切成 `auto_own`（SIGLA-2395）：卡不出这个按钮时 → 400。
 * 批准提议升连接授予（SIGLA-2396）而连接缺写 scope → 409 `NEEDS_AUTHORIZATION`，卡不动。
 */
mountEndpoint(
  botRoutes,
  answerApprovalEndpoint,
  async ({ botId, approvalId, ...body }, c) => {
    const { owner, stub } = ownerStub(c);
    const id = botIdOf(botId);
    if (!ID_PATTERN.test(approvalId))
      throw new HTTPException(409, { message: APPROVAL_NOT_PENDING });
    const { approved, routine, fields, autoOwn, catalogDescription } = domainInput(
      ApprovalAnswerRequestSchema,
      body,
    );
    const answer = await stub.runs().answerApproval(owner, id, approvalId, approved, {
      edited: routine,
      fields,
      autoOwn: autoOwn === true,
      skillCatalogDescription: catalogDescription,
    });
    if (answer === null) throw new HTTPException(404, { message: "BOT_NOT_FOUND" });
    // 改过的字段不可改 / 改完不合规（SIGLA-2394）：卡不动，改了再批
    if (answer === "invalid_edit" || answer === "auto_own_not_offered")
      throw new HTTPException(400, { message: "VALIDATION_ERROR" });
    if (answer === "not_pending") throw new HTTPException(409, { message: APPROVAL_NOT_PENDING });
    // 只能在手机上批准的卡（开实盘，SIGLA-2056）：别的端批准不动它
    if (answer === "phone_required") throw new HTTPException(403, { message: "PHONE_REQUIRED" });
    // 提议升连接授予而连接缺写 scope（SIGLA-2396）：卡不动，批准端先补授权再批
    if (answer === "needs_authorization")
      throw new HTTPException(409, { message: "NEEDS_AUTHORIZATION" });
    // 交易审批归交易执行环境结算（ADR-0320 §5，SIG-88）：客户端改连执行环境的 `POST /approvals/:id/answer`（SIG-89）
    if (answer === "execution_authority")
      throw new HTTPException(409, { message: "EXECUTION_AUTHORITY" });
    return { approval: answer };
  },
  capable("confirmProposal"),
);
