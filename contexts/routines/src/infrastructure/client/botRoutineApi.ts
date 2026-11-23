// `apps/bot` 的 Routine / 模板端点（SIGLA-1660）：`/bots/:botId/routines` CRUD、`/bots/:botId/routines/:routineId`
// 详情（最近 20 个 Run）、`POST /bots/from-template`。线上形状由 `@sigla/bot/contract` 派生（SIG-228），这里只做失败归一：错误体恒
// `{ error: "UPPER_CODE" }`，401 单列（会话失效），503 是全局暂停。
import ky, { HTTPError } from "ky";

import type { ModelSlot } from "@sigla/agent-tooling";
import type { ContractClient } from "@sigla/contract-kit/client";
import { isOneOf, isRecord } from "@sigla/shared-kernel/server";

import { API_BASE } from "../../contract/base";
import {
  createRoutineEndpoint,
  deleteRoutineEndpoint,
  generateWebhookEndpoint,
  revokeWebhookEndpoint,
  routinesEndpoint,
  testWebhookDeliveryEndpoint,
  updateRoutineEndpoint,
  webhookDeliveriesEndpoint,
} from "../../contract/routineEndpoints";
import type { WebhookInactiveReason } from "../../domain/calculators/routine/webhookIntake";
import { RUN_REJECT_REASONS } from "../../domain/value-objects/routine/hostVocab";
import {
  ROUTINE_WRITE_ERRORS,
  type RoutineView,
} from "../../domain/value-objects/routine/routineProtocol";
import type { Trigger } from "../../domain/value-objects/routine/trigger";
import type {
  RoutineWebhookAddress,
  WebhookDeliveryView,
} from "../../domain/value-objects/routine/webhookDelivery";
import { botContractClient } from "./botContract";
import { BotRoutineError, type BotRoutineFailure, type WebhookTestOutcome } from "./routineWire";

/** 表单提交的 Routine（建 / 整体改）。 */
export interface RoutineInput {
  readonly name: string;
  readonly task: string;
  readonly trigger: Trigger;
  readonly modelSlot: ModelSlot;
  readonly enabled: boolean;
  /**
   * 「允许自动下单」（SIGLA-1835）：`{ budgetUsd }` 开并给预算 / null 关；不带 = 不改（建时 = 不开）。授权住执行环境（SIG-91）：bot 只据它判引用约束，
   * 开关与预算由 `useCreateRoutine` / `useUpdateRoutine` 在 bot 存好之后写执行环境（开与调高只在手机）。
   */
  readonly autoTrade?: { readonly budgetUsd: string } | null;
  /** 「允许使用你的电脑」（SIGLA-2259）：一台电脑的 `nodeId` / null 关；不带 = 不改（建时 = 关）。 */
  readonly desktopNodeId?: string | null;
}

/** 模板实例化：设备时区 + 按 App locale 翻好的文案。 */
export interface FromTemplateInput {
  readonly templateKey: string;
  readonly timeZone: string;
  readonly copy: {
    readonly name: string;
    readonly instructions: string;
    readonly routineName: string;
    readonly task: string;
  };
}

/** 表单载荷 → bot 请求体：预算不进 bot（住交易执行环境，由客户端另写）。 */
function bodyOf<T extends Partial<RoutineInput>>(input: T) {
  const { autoTrade: _autoTrade, ...rest } = input;
  return rest;
}

function failureOfCode(code: string): BotRoutineFailure {
  const failure = code.toLowerCase();
  if (isOneOf(ROUTINE_WRITE_ERRORS, failure)) return failure;
  if (failure === "allowance_exhausted") return "allowance_exhausted";
  if (isOneOf(RUN_REJECT_REASONS, failure)) return "credential_unavailable";
  switch (failure) {
    case "bot_not_found":
    case "validation_error":
    case "paused":
      return failure;
    default:
      return "unknown";
  }
}

async function failureOf(error: unknown): Promise<BotRoutineFailure> {
  if (!(error instanceof HTTPError)) return "unknown";
  if (error.response.status === 401) return "session_invalid";
  try {
    const body: unknown = await error.response.json();
    return failureOfCode(isRecord(body) && typeof body["error"] === "string" ? body["error"] : "");
  } catch (parseError) {
    console.warn("[Bot routines] Error body wasn’t JSON", error.response.status, parseError);
    return "unknown";
  }
}

const ENDPOINTS = {
  routinesEndpoint,
  createRoutineEndpoint,
  updateRoutineEndpoint,
  deleteRoutineEndpoint,
  generateWebhookEndpoint,
  revokeWebhookEndpoint,
  webhookDeliveriesEndpoint,
  testWebhookDeliveryEndpoint,
} as const;

type Client = ContractClient<typeof ENDPOINTS>;

async function request<T>(
  origin: string,
  accessToken: string,
  run: (client: Client) => Promise<T>,
): Promise<T> {
  try {
    return await run(botContractClient(origin, accessToken, ENDPOINTS));
  } catch (error) {
    throw new BotRoutineError(await failureOf(error));
  }
}

const WEBHOOK_INACTIVE_REASONS = [
  "paused",
  "owner_inactive",
  "allowance",
  "credential",
] as const satisfies readonly WebhookInactiveReason[];

/** 409 `ROUTINE_INACTIVE` 是测试来件的一种结局（带 reason 给界面解释），不当失败。 */
async function inactiveOutcomeOf(error: unknown): Promise<WebhookTestOutcome | null> {
  if (!(error instanceof HTTPError) || error.response.status !== 409) return null;
  const body: unknown = await error.response
    .clone()
    .json()
    .catch(() => null);
  if (!isRecord(body) || body["error"] !== "ROUTINE_INACTIVE") return null;
  const reason = body["reason"];
  if (!isOneOf(WEBHOOK_INACTIVE_REASONS, reason)) throw new BotRoutineError("unknown");
  return { kind: "inactive", reason };
}

export function createBotRoutineApi(origin: string, accessToken: string) {
  const call = <T>(run: (client: Client) => Promise<T>) => request(origin, accessToken, run);
  return {
    list: async (botId: string): Promise<readonly RoutineView[]> =>
      (await call((client) => client.routinesEndpoint({ botId }))).routines,
    create: async (botId: string, input: RoutineInput): Promise<RoutineView> =>
      (await call((client) => client.createRoutineEndpoint({ botId, ...bodyOf(input) }))).routine,
    update: async (
      botId: string,
      routineId: string,
      patch: Partial<RoutineInput>,
    ): Promise<RoutineView> =>
      (await call((client) => client.updateRoutineEndpoint({ botId, routineId, ...bodyOf(patch) })))
        .routine,
    remove: async (botId: string, routineId: string) => {
      await call((client) => client.deleteRoutineEndpoint({ botId, routineId }));
    },
    /** 「生成地址」（SIGLA-2439）：签发 = 轮换；回执里的完整 URL 只出现这一次。 */
    generateWebhookAddress: (botId: string, routineId: string): Promise<RoutineWebhookAddress> =>
      call((client) => client.generateWebhookEndpoint({ botId, routineId })),
    /** 「撤销地址」（SIGLA-2442）：只作废不签发，回到「尚未生成地址」。 */
    revokeWebhookAddress: async (botId: string, routineId: string) => {
      await call((client) => client.revokeWebhookEndpoint({ botId, routineId }));
    },
    /** 投递记录（SIGLA-2441）：该 Routine 最近的来件，新的在前。 */
    webhookDeliveries: async (botId: string, routineId: string): Promise<WebhookDeliveryView[]> =>
      (await call((client) => client.webhookDeliveriesEndpoint({ botId, routineId }))).deliveries,
    /**
     * 「发一条测试来件」（SIGLA-2441）：409 `ROUTINE_INACTIVE` 是一种结局（带 reason 给界面解释），不当失败抛；其余错误照常归一。
     * 窗口内重复而原件没起 Run（只有结局、没有 runId）不是测试来件会走到的路径，按坏响应处理。
     */
    sendTestWebhookDelivery: async (
      botId: string,
      routineId: string,
    ): Promise<WebhookTestOutcome> => {
      try {
        const body = await botContractClient(
          origin,
          accessToken,
          ENDPOINTS,
        ).testWebhookDeliveryEndpoint({
          botId,
          routineId,
        });
        if (!("runId" in body)) throw new BotRoutineError("unknown");
        return {
          kind: body.duplicate === true ? "duplicate" : "accepted",
          deliveryId: body.deliveryId,
          runId: body.runId,
        };
      } catch (error) {
        const inactive = await inactiveOutcomeOf(error);
        if (inactive !== null) return inactive;
        if (error instanceof BotRoutineError) throw error;
        throw new BotRoutineError(await failureOf(error));
      }
    },
    /**
     * 模板实例化（`POST /bots/from-template`，SIG-234）：端点归核心（`@sigla/bot/contract`），能力 context 不引核心契约，这里直接发、
     * bot 那半交回调方解（核心的 `decodeBotView`），失败照 Routine 写入归一。
     */
    fromTemplate: async <TBot>(
      input: FromTemplateInput,
      decodeBot: (value: unknown) => TBot | null,
    ): Promise<{ readonly bot: TBot }> => {
      let body: unknown;
      try {
        body = await ky
          .post(`${origin.replace(/\/$/, "")}${API_BASE}/bots/from-template`, {
            headers: { authorization: `Bearer ${accessToken}` },
            json: input,
            timeout: 15_000,
            retry: 0,
          })
          .json();
      } catch (error) {
        throw new BotRoutineError(await failureOf(error));
      }
      const bot = isRecord(body) ? decodeBot(body["bot"]) : null;
      if (bot === null) throw new BotRoutineError("unknown");
      return { bot };
    },
  };
}

export type BotRoutineApi = ReturnType<typeof createBotRoutineApi>;
