import { ConnectorToolError, type ConnectorManifest } from "@sigla/agent-tooling";

import type { Connection } from "../../domain/connections/connection";
import type {
  CalendarEventCardWire,
  ExternalWriteConnectionLabel,
  ExternalWriteFailure,
  ExternalWriteWarnings,
  NotionPageCardWire,
  TelegramMessageCardWire,
} from "../../domain/connectors/externalWrite";
import { isGoogleCalendarWriteTool } from "../../domain/connectors/google-calendar/googleCalendarTools";
import { mcpResultJson, mcpResultText } from "../../domain/connectors/mcp/mcpTools";
import { notionRemoteArgs } from "../../domain/connectors/notion/notionOverlay";
import {
  CreatePageInputSchema,
  isNotionWriteTool,
  NOTION_ID_PATTERN,
  NOTION_TOOL_NAMES,
  UpdatePageInputSchema,
} from "../../domain/connectors/notion/notionTools";
import {
  isTelegramWriteTool,
  SendMessageInputSchema,
} from "../../domain/connectors/telegram/telegramTools";
import type { CalendarApi } from "../../infrastructure/connectors/google-calendar/googleCalendarApi";
import type { TelegramBotApi } from "../../infrastructure/connectors/telegram/telegramBotApi";
import {
  calendarEventIdOf,
  calendarWriteAction,
  calendarWriteIsOwnSpace,
  calendarWritePayloadTexts,
  calendarWriteRecipients,
  executeCalendarWrite,
  parseCalendarWriteArgs,
  prepareCalendarWrite,
} from "./google-calendar/googleCalendarWrites";
import type { McpSessionPool } from "./mcp/mcpSessions";

// 对外写管线里按 connector 不同的那几步（SIGLA-2394 起 Calendar，SIGLA-2399 加 Notion）：入参规范化、写入目标是不是所有者独占空间、惰性
// 检查的写入文本与收件人、建卡前置与卡、执行。闸、审批、执行账本、审计、自动执行计数都在 `ExternalWriteService`，与 connector 无关。

/** 一次执行的结局：生效（对方对象 id）/ 确定没生效（什么都没改）/ 已发出但结果不明（永不重发）。 */
export type WriteAttemptOutcome =
  | { readonly kind: "applied"; readonly objectId: string }
  | {
      readonly kind: "rejected";
      readonly error: ExternalWriteFailure;
      readonly message: string;
    }
  | { readonly kind: "unresolved" };

export type ParsedWriteArgs =
  | { readonly ok: true; readonly args: Record<string, unknown> }
  | { readonly ok: false; readonly message: string };

/** 卡上与 connector 无关的部分（`ExternalWriteService` 算好交给适配器拼卡）。 */
export interface WriteCardCommon {
  readonly connection: ExternalWriteConnectionLabel;
  readonly send: boolean;
  readonly editableFields: readonly string[];
  readonly offerAutoOwn: boolean;
  readonly ownSpace: boolean;
  readonly warnings?: ExternalWriteWarnings;
  /**
   * 发出卡在污染 Run 里的警示（ADR-0292 §5）：收件人 / 正文要到建卡时才读得到的 connector（Gmail 发草稿）用它按读到的内容重算；
   * 不是污染 Run 里的发出卡为 undefined。
   */
  readonly warningsFor?: (
    recipients: readonly string[],
    payload: readonly string[],
  ) => ExternalWriteWarnings | undefined;
}

export interface WriteContext {
  readonly manifest: ConnectorManifest;
  readonly connection: Connection;
  readonly runId: string | null;
  readonly signal?: AbortSignal;
}

export interface ExternalWriteAdapter {
  handles(name: string): boolean;
  parseArgs(name: string, input: unknown): ParsedWriteArgs;
  /** 写入目标是不是所有者独占的空间（闸第 4 条 `own_write_shared_target`）。 */
  ownSpace(name: string, args: Readonly<Record<string, unknown>>, connection: Connection): boolean;
  /** 惰性内容检查的写入文本（ADR-0292 §6）。 */
  payloadTexts(name: string, args: Readonly<Record<string, unknown>>): readonly string[];
  /** 发出类的收件人（「新收件人」警示）。 */
  recipients(name: string, args: Readonly<Record<string, unknown>>): readonly string[];
  /** 建卡前置核验 + 卡预览。前置不满足 / 连不上抛 {@link ConnectorToolError}（作为 tool 结果回给模型）。 */
  prepareCard(
    name: string,
    args: Readonly<Record<string, unknown>>,
    common: WriteCardCommon,
    context: WriteContext,
  ): Promise<unknown>;
  /**
   * 批准后执行：确定没发出的失败直接 `rejected`；`submit()` 置 submitted（回 false = 这次尝试已被别处推进，不发），之后结果不明即
   * `unresolved`。
   */
  execute(
    name: string,
    args: Readonly<Record<string, unknown>>,
    context: WriteContext & {
      /** 发起这次写的 bot（Telegram `send_message` 落到它的 topic，SIGLA-2472）。 */
      readonly botId: string;
      readonly approvalId: string;
      readonly submit: () => boolean;
      /** 这次是 `auto_own` 过闸、由 policy 放行的执行（不是所有者点的批准）。 */
      readonly auto?: boolean;
      /** 建卡时存下的预览（卡上给所有者看的那份；Gmail 发草稿据它核草稿没被改过）。 */
      readonly preview?: unknown;
    },
  ): Promise<WriteAttemptOutcome>;
  /**
   * 批准审计的附加字段（ADR-0299 §6）：缺省只记改了哪些字段与日历参会人的原值 / 改后值；Gmail 发草稿记收件人原值与改后值、正文哈希。
   */
  approvalAudit?(
    name: string,
    edited: Readonly<Record<string, unknown>>,
    original: Readonly<Record<string, unknown>> | undefined,
    preview: unknown,
  ): Promise<Readonly<Record<string, unknown>>>;
}

// ── Google Calendar ──────────────────────────────────────────────────────────

export function calendarWriteAdapter(
  calendarApi: (
    manifest: ConnectorManifest,
    connection: Connection,
    signal?: AbortSignal,
  ) => Promise<CalendarApi | null>,
): ExternalWriteAdapter {
  const apiOf = async (context: WriteContext) => {
    const api = await calendarApi(context.manifest, context.connection, context.signal);
    if (api === null) {
      throw new ConnectorToolError(
        "connector_unavailable",
        `${context.manifest.title} is not available right now`,
      );
    }
    return api;
  };
  const tool = (name: string) => {
    if (!isGoogleCalendarWriteTool(name)) throw new Error(`"${name}" is not a calendar write`);
    return name;
  };
  return {
    handles: isGoogleCalendarWriteTool,
    parseArgs: (name, input) => parseCalendarWriteArgs(tool(name), input),
    ownSpace: (_name, args, connection) =>
      calendarWriteIsOwnSpace(args, connection.externalAccount),
    payloadTexts: (name, args) => calendarWritePayloadTexts(tool(name), args),
    recipients: (name, args) => calendarWriteRecipients(tool(name), args),
    prepareCard: async (name, args, common, context) => {
      const current = await prepareCalendarWrite(tool(name), args, await apiOf(context));
      const card: CalendarEventCardWire = {
        kind: "google_calendar.event",
        action: calendarWriteAction(tool(name)),
        connection: common.connection,
        send: common.send,
        current,
        editableFields: common.editableFields,
        calendar: common.ownSpace ? null : String(args["calendarId"]),
        offerAutoOwn: common.offerAutoOwn,
        ...(common.warnings === undefined ? {} : { warnings: common.warnings }),
      };
      return card;
    },
    execute: async (name, args, context) => {
      let api: CalendarApi;
      try {
        api = await apiOf(context);
      } catch {
        return {
          kind: "rejected",
          error: "connector_unavailable",
          message: `Nothing was changed: ${context.manifest.title} is not available right now.`,
        };
      }
      return executeCalendarWrite(tool(name), args, api, {
        idempotencyKey: await calendarEventIdOf(context.approvalId),
        submit: context.submit,
      });
    },
  };
}

// ── Notion（远端 MCP）─────────────────────────────────────────────────────────

/** 写结果里对方返回的页 id：建页取 `pages[0].id`，改页取 `page_id`；取不到用入参里的页 id。 */
function notionObjectId(result: unknown, args: Readonly<Record<string, unknown>>): string {
  const json = mcpResultJson(result);
  const pages = json?.["pages"];
  const first = Array.isArray(pages)
    ? (pages[0] as Record<string, unknown> | undefined)
    : undefined;
  const candidate = first?.["id"] ?? json?.["page_id"] ?? args["pageId"];
  return typeof candidate === "string" && NOTION_ID_PATTERN.test(candidate) ? candidate : "";
}

export function notionWriteAdapter(sessions: McpSessionPool): ExternalWriteAdapter {
  return {
    handles: isNotionWriteTool,
    parseArgs: (name, input) => {
      const schema =
        name === NOTION_TOOL_NAMES.createPage ? CreatePageInputSchema : UpdatePageInputSchema;
      const parsed = schema.safeParse(input);
      if (parsed.success) return { ok: true, args: parsed.data };
      const issue = parsed.error.issues[0];
      return {
        ok: false,
        message:
          issue === undefined
            ? "invalid input"
            : `${issue.path.join(".") || "input"}: ${issue.message}`,
      };
    },
    // 文档内容写入算自有写（ADR-0291 §3.3「Notion 同用」），但「所有者独占」只认不挂父页的建页（落在 workspace 根的私有页）：
    // 挂在某页下 / 改已有页时，那一页可能被分享给别人（客人、共享 teamspace、公开页），Notion 不给我们判据——按共享目标对待
    //（`own_write_shared_target`），只走人审、不自动执行。否则污染 Run 可经注入把私有内容写到攻击者看得到的页下（SIGLA-2399 security-review）。
    ownSpace: (name, args) =>
      name === NOTION_TOOL_NAMES.createPage && args["parentPageId"] === undefined,
    payloadTexts: (_name, args) =>
      ["title", "content"].flatMap((key) => {
        const value = args[key];
        return typeof value === "string" && value !== "" ? [value] : [];
      }),
    recipients: () => [],
    prepareCard: (name, _args, common) => {
      const card: NotionPageCardWire = {
        kind: "notion.page",
        action: name === NOTION_TOOL_NAMES.createPage ? "create" : "update",
        connection: common.connection,
        send: false,
        editableFields: common.editableFields,
        offerAutoOwn: common.offerAutoOwn,
      };
      return Promise.resolve(card);
    },
    execute: async (name, args, context) => {
      if (!isNotionWriteTool(name)) throw new Error(`"${name}" is not a notion write`);
      let submitted = false;
      try {
        const result = await sessions.with(
          { runId: context.runId, manifest: context.manifest, connection: context.connection },
          (session) =>
            session.call(name, notionRemoteArgs(name, args), {
              beforeSend: () => {
                submitted = context.submit();
                return submitted;
              },
            }),
        );
        const { isError } = mcpResultText(result);
        // tool 级错误（server 收到并拒了，如页不存在 / 没权限）：确定没改。正文是对方写的，不进结果。
        if (isError) {
          return {
            kind: "rejected",
            error: "invalid_input",
            message: `Nothing was changed: ${context.manifest.title} refused the request.`,
          };
        }
        return { kind: "applied", objectId: notionObjectId(result, args) };
      } catch (error) {
        const known =
          error instanceof ConnectorToolError ? (error as ConnectorToolError<string>) : null;
        // 没发出；或发了但对方明确拒了认证（401 强刷后仍 401）/ 本地限速没放行：都确定没改。其余（5xx / 网络 / 协议错）结果不明。
        if (
          !submitted ||
          known?.code === "connection_unavailable" ||
          known?.code === "connector_rate_limited"
        ) {
          return {
            kind: "rejected",
            error:
              known?.code === "connection_unavailable"
                ? "connection_unavailable"
                : known?.code === "connector_rate_limited"
                  ? "connector_rate_limited"
                  : "connector_unavailable",
            message: `Nothing was changed: ${known?.message ?? `${context.manifest.title} could not be reached`}.`,
          };
        }
        return { kind: "unresolved" };
      }
    },
  };
}

// ── Telegram（平台 bot，account_link，SIGLA-2400）────────────────────────────

/**
 * 给所有者自己发消息（ADR-0291 §3.5）：收件人恒为连接里绑定的私聊（入参里没有收件人），所以写入目标恒是所有者独占空间、没有收件人
 * 警示。平台 bot token 只在 `TelegramBotApi` 里。
 */
export function telegramWriteAdapter(deps: {
  /** 本环境的平台 bot；没配 → null。 */
  readonly api: () => TelegramBotApi | null;
  /** 连接绑定的 chat_id（外部账号主体）。 */
  readonly chatOf: (connection: Connection) => string | null;
  /** 发送时发现被拉黑 / 会话没了：连接转 `needs_reauth`（重新绑定）。 */
  readonly onBlocked: (connection: Connection) => void;
  /**
   * 这个 chat 里该 bot 的私聊 topic（ADR-0306 §4，SIGLA-2472）：chat 是本所有者的 Channel 身份且该 bot 有 topic → thread id，所有者在其下回复
   * 即进该 bot 的线程；否则 null（发主聊天）。
   */
  readonly topicOf: (chatId: string, botId: string) => number | null;
}): ExternalWriteAdapter {
  return {
    handles: isTelegramWriteTool,
    parseArgs: (_name, input) => {
      const parsed = SendMessageInputSchema.safeParse(input);
      if (parsed.success) return { ok: true, args: parsed.data };
      const issue = parsed.error.issues[0];
      return {
        ok: false,
        message:
          issue === undefined
            ? "invalid input"
            : `${issue.path.join(".") || "input"}: ${issue.message}`,
      };
    },
    // 收件人恒为绑定的私聊；新 chat 须所有者在发起端确认才落连接（SIGLA-2380 review 第 1 / 2 条），自动执行另要所有者对该 bot 显式
    // 开 `auto_own`（缺省 `ask`）——两道都是所有者本人做的，所以按自有空间。
    ownSpace: () => true,
    payloadTexts: (_name, args) => (typeof args["text"] === "string" ? [args["text"]] : []),
    recipients: () => [],
    prepareCard: (_name, _args, common, context) => {
      if (deps.api() === null) {
        throw new ConnectorToolError(
          "connector_unavailable",
          `${context.manifest.title} is not available right now`,
        );
      }
      const card: TelegramMessageCardWire = {
        kind: "telegram.message",
        connection: common.connection,
        send: false,
        editableFields: common.editableFields,
        offerAutoOwn: common.offerAutoOwn,
      };
      return Promise.resolve(card);
    },
    execute: async (name, args, context) => {
      if (!isTelegramWriteTool(name)) throw new Error(`"${name}" is not a telegram write`);
      const api = deps.api();
      const chatId = deps.chatOf(context.connection);
      if (api === null || chatId === null) {
        return {
          kind: "rejected",
          error: "connector_unavailable",
          message: `Nothing was sent: ${context.manifest.title} is not available right now.`,
        };
      }
      const messageThreadId = deps.topicOf(chatId, context.botId);
      const signal = context.signal === undefined ? {} : { signal: context.signal };
      let outcome = await api.sendMessage(chatId, String(args["text"]), {
        beforeSend: context.submit,
        ...(messageThreadId === null ? {} : { messageThreadId }),
        ...signal,
      });
      // topic 已不在（400，确定没发出，SIGLA-2468）：改发主聊天，消息不丢；topic 重建归下一次 Channel 往来
      if (outcome.kind === "topic_missing") {
        outcome = await api.sendMessage(chatId, String(args["text"]), signal);
      }
      switch (outcome.kind) {
        case "sent":
          return { kind: "applied", objectId: outcome.messageId };
        case "blocked":
          deps.onBlocked(context.connection);
          return {
            kind: "rejected",
            error: "connection_unavailable",
            message:
              "Nothing was sent: the owner's Telegram chat with the Sigla bot is no longer available. Ask the owner to connect Telegram again.",
          };
        case "rate_limited":
          return {
            kind: "rejected",
            error: "connector_rate_limited",
            message: "Nothing was sent: Telegram is rate limiting messages; try again shortly.",
          };
        // 主聊天不会再回 topic_missing；按被拒兜底
        case "rejected":
        case "topic_missing":
          return {
            kind: "rejected",
            error: "connector_unavailable",
            message: "Nothing was sent: Telegram refused the message.",
          };
        case "not_sent":
          return {
            kind: "rejected",
            error: "connector_unavailable",
            message: "Nothing was sent.",
          };
        case "unresolved":
          return { kind: "unresolved" };
      }
    },
  };
}
