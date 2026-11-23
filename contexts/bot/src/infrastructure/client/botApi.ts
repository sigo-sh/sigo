// `apps/bot` 的 bot 管理 / 运行详情 / 确认卡 / WS 票据端点（SIGLA-1656 / SIGLA-1831 / ADR-0295）。线上形状由
// `@sigla/bot/contract` 的描述符派生（SIG-228），返回值就是领域视图（契约 ⇄ 领域同形由 `contractConformance.test.ts` 守），这里只做
// 失败归一：错误体恒 `{ error: "UPPER_CODE" }`，401 单列（会话失效，调用方清 token），503 是全局暂停（调用方重拉 `/me` 让 Bot tab 换态）。
// 「连接」页的端点归 `@sigla/connectors`，产物下载与文件上传归 `@sigla/execution-target`。
import { HTTPError } from "ky";

import type { ApprovalStatus } from "@sigla/approval-protocol";
import type { EndpointInput } from "@sigla/contract-kit";
import type { ContractClient } from "@sigla/contract-kit/client";
import { isRecord } from "@sigla/shared-kernel/server";

import { wsTicketEndpoint } from "../../contract/accountEndpoints";
import {
  answerApprovalEndpoint,
  botsEndpoint,
  createBotEndpoint,
  deleteBotEndpoint,
  runEndpoint,
  runsEndpoint,
  updateBotEndpoint,
} from "../../contract/botEndpoints";
import { APPROVAL_NOT_PENDING } from "../../domain/value-objects/approvalProtocol";
import type { BotView, RunView } from "../../domain/value-objects/chatProtocol";
import { botContractClient } from "./botContract";

export type BotApiFailure =
  | "session_invalid"
  | "paused"
  | "bot_not_found"
  /** 连接已不在（断开 / 另一台设备删了）。 */
  | "connection_not_found"
  /** 内置连接（HL）不可断开 / 改名。 */
  | "builtin_connection"
  /** 别名在同一 connector 内已被占用。 */
  | "alias_taken"
  /** 该 connector 已到连接数上限。 */
  | "connection_limit"
  /** 草稿已不在 / 不是待确认 / 完成码不对。 */
  | "draft_not_found"
  /** 展开运行详情时该 Run 已不在（bot 被删重建等）。 */
  | "run_not_found"
  /** 所有者存储越过硬上限（ADR-0328 §4）：删掉不用的 bot / 文件腾出空间后恢复。 */
  | "owner_storage_full"
  | "validation_error"
  /** 确认卡已答过 / 已过期（另一台设备答了、或过了 deadline）。 */
  | "approval_not_pending"
  /** 没有可用凭证（没接 / 失效 / 余额耗尽）。 */
  | "credential_unavailable"
  /** 批准「提议升连接授予」而连接缺写 scope（SIGLA-2396）：卡不动，先补授权再批。 */
  | "needs_authorization"
  | "unknown";

export class BotApiError extends Error {
  readonly failure: BotApiFailure;

  constructor(failure: BotApiFailure) {
    super(`Bot API request failed: ${failure}`);
    this.name = "BotApiError";
    this.failure = failure;
  }
}

/** 建 bot 的入参（名字 / 说明 / 头像）。 */
export type BotInput = EndpointInput<typeof createBotEndpoint>;

/** `PATCH /bots/:botId` 的可改字段：表单三项 + 静音通知（SIGLA-1679）。 */
type BotPatchWire = Omit<EndpointInput<typeof updateBotEndpoint>, "botId">;
export type BotPatch = { readonly [K in keyof BotPatchWire]?: Exclude<BotPatchWire[K], undefined> };

/**
 * `{ bots }` 的线上形状 → 列表（按创建先后）。首页快照存的也是这个形状，走同一份解析；坏形状抛（不静默丢 bot，界面出重试）。
 */
export function decodeBots(body: unknown): readonly BotView[] {
  const parsed = botsEndpoint.response.safeParse(body);
  if (!parsed.success) throw new BotApiError("unknown");
  return parsed.data.bots;
}

const CODE_FAILURES: Readonly<Record<string, BotApiFailure>> = {
  PAUSED: "paused",
  BOT_NOT_FOUND: "bot_not_found",
  CONNECTION_NOT_FOUND: "connection_not_found",
  BUILTIN_CONNECTION: "builtin_connection",
  ALIAS_TAKEN: "alias_taken",
  CONNECTION_LIMIT: "connection_limit",
  DRAFT_NOT_FOUND: "draft_not_found",
  RUN_NOT_FOUND: "run_not_found",
  OWNER_STORAGE_FULL: "owner_storage_full",
  VALIDATION_ERROR: "validation_error",
  [APPROVAL_NOT_PENDING]: "approval_not_pending",
  NO_CREDENTIAL: "credential_unavailable",
  INVALID_KEY: "credential_unavailable",
  OUT_OF_CREDIT: "credential_unavailable",
  NEEDS_AUTHORIZATION: "needs_authorization",
};

async function failureOf(error: unknown): Promise<BotApiFailure> {
  if (!(error instanceof HTTPError)) return "unknown";
  if (error.response.status === 401) return "session_invalid";
  try {
    const body: unknown = await error.response.json();
    const code = isRecord(body) && typeof body["error"] === "string" ? body["error"] : "";
    return CODE_FAILURES[code] ?? "unknown";
  } catch (parseError) {
    console.warn("[Bot API] Error body wasn’t JSON", error.response.status, parseError);
    return "unknown";
  }
}

const ENDPOINTS = {
  botsEndpoint,
  createBotEndpoint,
  updateBotEndpoint,
  deleteBotEndpoint,
  runsEndpoint,
  runEndpoint,
  answerApprovalEndpoint,
  wsTicketEndpoint,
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
    throw new BotApiError(await failureOf(error));
  }
}

/** 一次拉多少条运行详情：线程首屏够用；上限 200 归服务端。 */
export const RUNS_PAGE_LIMIT = 50;

export function createBotApi(origin: string, accessToken: string) {
  const call = <T>(run: (client: Client) => Promise<T>) => request(origin, accessToken, run);
  const botPath = (botId: string) => `/bots/${encodeURIComponent(botId)}`;
  return {
    list: async (): Promise<readonly BotView[]> =>
      (await call((client) => client.botsEndpoint())).bots,
    create: async (input: BotInput): Promise<BotView> =>
      (await call((client) => client.createBotEndpoint(input))).bot,
    update: async (botId: string, input: BotPatch): Promise<BotView> =>
      (await call((client) => client.updateBotEndpoint({ botId, ...input }))).bot,
    /** 删 bot：回因可见范围变空被自动停用的 skill（ADR-0307 §3.3）。 */
    remove: async (botId: string) =>
      (await call((client) => client.deleteBotEndpoint({ botId }))).disabledSkills,
    runs: async (botId: string): Promise<readonly RunView[]> =>
      (await call((client) => client.runsEndpoint({ botId, limit: RUNS_PAGE_LIMIT }))).runs,
    /** 单个 Run 的完整详情：线程里展开某条消息的运行详情时懒加载（摘要已随消息 metadata 到达，SIGLA-1897）。 */
    run: async (botId: string, runId: string): Promise<RunView> =>
      (await call((client) => client.runEndpoint({ botId, runId }))).run,
    /**
     * 答确认卡：批准即服务端同步执行，回答完这一刻的状态（executed / failed / denied）；回执另经 WS 推进线程。
     * 已答过 / 已过期 → `approval_not_pending`。
     */
    answerApproval: async (
      botId: string,
      approvalId: string,
      approved: boolean,
      /** 「Edit first」带修改批准 Routine 提案（SIGLA-1841）：落库的是这份，不是模型提的原意图；只随 approved。 */
      routine?: object,
      /** 对外写卡上改过的字段（SIGLA-2394，ADR-0290 §6）：只随 approved。 */
      fields?: Readonly<Record<string, unknown>>,
      /** 「批准并让此 bot 自动执行」（SIGLA-2395）：只随 approved。 */
      autoOwn?: boolean,
      /** bot 自写 skill 卡上补的目录描述（SIGLA-2490，ADR-0307 §8）：只随 approved。 */
      catalogDescription?: string,
    ): Promise<ApprovalStatus> =>
      (
        await call((client) =>
          client.answerApprovalEndpoint({
            botId,
            approvalId,
            approved,
            ...(routine === undefined ? {} : { routine: routine as never }),
            ...(fields === undefined ? {} : { fields }),
            ...(autoOwn === true ? { autoOwn: true } : {}),
            ...(catalogDescription === undefined ? {} : { catalogDescription }),
          }),
        )
      ).approval.status,
    /** WS 票据：一次性、60s 有效，每次（重）连前现换（长 token 永不进 URL，SIGLA-1617）。 */
    wsTicket: async (botId: string): Promise<string> =>
      (await call((api) => api.wsTicketEndpoint({ bot: botId }))).ticket,
  };
}

export type BotApi = ReturnType<typeof createBotApi>;
