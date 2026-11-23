import type { WebSocketHandlers } from "agents/websockets";

import {
  CHAT_SKILL_MENTIONS_FIELD,
  MESSAGE_SKILL_REFS_METADATA_KEY,
  type SkillRef,
} from "@sigla/agent-tooling";
import { CHAT_FRAME } from "@sigla/bot/contract";
import {
  BOT_WS_CLOSE,
  CHAT_ATTACHMENTS_FIELD,
  CHAT_REJECT_RESETS_AT_FIELD,
  CHAT_REPLY_TO_FIELD,
  CHAT_SESSION_TOKEN_FIELD,
  EDIT_METHOD,
  EditArgsSchema,
  LOAD_OLDER_METHOD,
  LoadOlderArgsSchema,
  MESSAGE_ATTACHMENTS_METADATA_KEY,
  MESSAGE_EDITED_AT_METADATA_KEY,
  MESSAGE_REACTIONS_METADATA_KEY,
  MESSAGE_REMOVED_METADATA_KEY,
  MESSAGE_REPLY_METADATA_KEY,
  normalizeReactionEmoji,
  parseChatAttachments,
  REACT_METHOD,
  ReactArgsSchema,
  REMOVE_METHOD,
  RemoveArgsSchema,
  type BotAccess,
  type ChatAttachment,
  type ChatRejectReason,
  type EditError,
  type LoadOlderResult,
  type PlatformRejection,
  type ReactError,
  type RemoveError,
  type ReplyAuthorKind,
} from "@sigla/bot/server";
import { redactWebhookAddressesInMessages } from "@sigla/routines/server";
import { parseSkillMentionIds } from "@sigla/skills/server";

type Connection = Parameters<NonNullable<WebSocketHandlers["onConnect"]>>[0];

// Think chat 协议帧名（agents SDK 的 `CHAT_MESSAGE_TYPES`，SDK 未公开导出；升级 agents 时随 port 回归核对）：与 WS 描述符同一份，
// 住 `@sigla/bot/contract`（ADR-0319）。RPC 帧是 `useAgent` 的 `MessageType.RPC`（client `react.js` 解析）。
const CHAT_REQUEST = CHAT_FRAME.request;
const CHAT_RESPONSE = CHAT_FRAME.response;
export const CHAT_MESSAGES = CHAT_FRAME.messages;
const CHAT_CLEAR = CHAT_FRAME.clear;
const TOOL_RESULT = CHAT_FRAME.toolResult;
const TOOL_APPROVAL = CHAT_FRAME.toolApproval;
const RPC = CHAT_FRAME.rpc;

/** 一次会话复验的结论；`unavailable` = server 不可达，不当成会话失效（否则客户端会误清本地会话）。 */
export type SessionCheck = "valid" | "invalid" | "unavailable";

/** 回复目标的发送时快照（SIG-250）：作者 + 折叠空白的纯文字摘录。 */
export interface ReplySnapshot {
  readonly author: ReplyAuthorKind;
  readonly excerpt: string;
}

/** `react` RPC 的业务结果；失败码由 `REACT_ERRORS` 收口（`invalid_args` / `unknown_method` / `internal` 在闸里回）。 */
export type ReactOutcome =
  | { readonly ok: true; readonly active: boolean }
  | {
      readonly ok: false;
      readonly error: Exclude<ReactError, "invalid_args" | "unknown_method" | "internal">;
    };

/** 编辑 / 撤回的业务结果；闸负责入参（`invalid_args`）、方法（`unknown_method`）与未预期错误（`internal`）。 */
export type EditOutcome =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly error: Exclude<EditError, "invalid_args" | "unknown_method" | "internal">;
    };

export type RemoveOutcome =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly error: Exclude<RemoveError, "invalid_args" | "unknown_method" | "internal">;
    };

export interface ChatGateDeps {
  /** 用户发起的每一轮都复验 users 会话（SIGLA-1617「会话只管连接」）。 */
  verifySession(token: string): Promise<SessionCheck>;
  /** 入口放行（KV 全局暂停，读失败 fail-closed）：连接期间暂停也要挡住（SIGLA-1664）。 */
  access(): Promise<BotAccess>;
  /**
   * 提交前的模型接入闸（ADR-0239）：BYOK 看凭证、托管看当日额度；null = 可以提交。`resetsAt` 随 done 帧下发
   *（`allowance_exhausted` 才有）。
   */
  accessReject(): Promise<PlatformRejection | null>;
  /** 拒绝时回给客户端的服务端线程（撤掉客户端乐观插入的那条消息；已投影回执）。 */
  transcript(): Promise<unknown[]>;
  /** 交给 ThinkChat 的连接：它直接往里写的线程快照（连上时 / 拒收时）也要投影回执（{@link threadConnection}）。 */
  wrap(connection: Connection): Connection;
  /**
   * `loadOlder` RPC（SIGLA-1896，ADR-0229 §3）：`beforeId` 之前的至多 `limit` 条（已投影）；null = `beforeId` 不在线程里。
   * 只读本连接 `?bot=` 那个 bot 的线程，不产生 Run，故不要每轮的 `sessionToken`（升级时 ticket + 每帧租约复验已在前面）。
   */
  loadOlder(beforeId: string, limit: number): Promise<LoadOlderResult | null>;
  /**
   * 这条消息 id 已搬进冷归档（ADR-0242 不变量 5）。Think 判「已落过」只查热尾，已归档的 id 会被当成新消息再写一行，下一次
   * 搬家就撞主键、压缩从此卡死；入口把它按已落过处理。
   */
  isArchived(messageId: string): boolean;
  /**
   * 点名 skill 的解析（SIGLA-2483，ADR-0307 §4.4）：每个 id 都得是本 bot 此刻可点名的（启用、可见、需要的连接满足，含仅点名的），
   * 成功即钉住当前版本；任一不可点名 → null（整组拒绝，不产生 Run）。
   */
  resolveSkillMentions(skillIds: readonly string[]): readonly SkillRef[] | null;
  /**
   * 回复目标的消息（热尾或冷归档，SIG-250）：null = 不在本 bot 线程里（这条回复按普通消息发出）。
   * 只读一条，不读全量线程。
   */
  replyTarget(targetId: string): Promise<ReplySnapshot | null>;
  /** 记下这条用户消息的回复引用（发送时快照；同一条消息 id 重复发送保留首次）。 */
  recordReply(input: {
    readonly messageId: string;
    readonly replyToMessageId: string;
    readonly author: ReplyAuthorKind;
    readonly excerpt: string;
  }): void;
  /** 加 / 取消一个表情（SIG-250）：写库后推增量帧，所有连着的设备同步。 */
  react(messageId: string, emoji: string): Promise<ReactOutcome>;
  /** 编辑自己的一条消息（SIG-256）：写覆写、bump 版本并推增量帧；服务端校验归属 / 时限 / 墓碑。 */
  edit(messageId: string, text: string): Promise<EditOutcome>;
  /** 撤回自己的一条消息（SIG-256）：写墓碑、bump 版本并推增量帧；已撤回 → `already_removed`。 */
  remove(messageId: string): Promise<RemoveOutcome>;
}

/**
 * 包在某 bot 的 `ThinkChat` handler 外面的闸（SIGLA-1656）：
 * - `submit-message`：先复验会话（失效以 `BOT_WS_CLOSE.sessionInvalid` 断开）与入口放行（全局暂停以
 *   `BOT_WS_CLOSE.accessRevoked` 断开），再过模型接入闸（BYOK 没有可用凭证 / 托管当日额度用完
 *   ⇒ 不提交、不产生 Run，done 帧带拒绝原因，额度用完另带 `resetsAt`），再校验页面上下文附件（只认领域 ID，畸形 / 超量 / 带多余字段
 *   ⇒ 不提交，done 帧 body = `invalid_attachments`；SIGLA-1816），通过后剥掉 token、附件字段与 client tools、把校验后
 *   重建的附件写进最后一条用户消息的 metadata，再把用户消息里粘进来的我方 webhook 地址换成占位（ADR-0305 §10），交给 ThinkChat
 *  （确认卡不挂起 tool part，新消息不必先收卡，SIGLA-1831）；
 * - `clear` / `regenerate`：一 bot 恒一条线程、没有「新对话」，忽略（regenerate 回 skipped 让客户端收尾）；
 * - client tool 结果 / tool 审批：一律忽略。没有 client tool，也没有 Think 审批；确认卡只走 Bearer 鉴权的 HTTP
 *   （`POST /bots/:botId/approvals/:approvalId`，SIGLA-1831）——WS 上谁都答不了；
 * - `rpc`：只认 `loadOlder`（SIGLA-1896）。不用 `@callable` / `WebSockets` 的 `callables`——它们先于 BotRouter 执行、
 *   绕过会话闸（FINDINGS Q5）；这里已在 BotRouter 的 `admit` 之后、按 bot 分发。响应直接写原连接，不进 ThinkChat；
 * - 其余帧（取消、续流探测 / 确认）原样放行。
 */
export function gateChat(chat: WebSocketHandlers, deps: ChatGateDeps): WebSocketHandlers {
  return {
    ...chat,
    ...(chat.onConnect === undefined
      ? {}
      : { onConnect: (connection, ...rest) => chat.onConnect?.(deps.wrap(connection), ...rest) }),
    async onMessage(raw, message) {
      const connection = deps.wrap(raw);
      if (typeof message !== "string") return chat.onMessage?.(connection, message) ?? false;
      const frame = parseFrame(message);
      if (frame === null) return chat.onMessage?.(connection, message) ?? false;

      switch (frame["type"]) {
        case CHAT_CLEAR:
        case TOOL_RESULT:
        case TOOL_APPROVAL:
          return true;
        case RPC:
          await answerRpc(raw, frame, deps);
          return true;
        case CHAT_REQUEST: {
          const id = typeof frame["id"] === "string" ? frame["id"] : null;
          const init = isRecord(frame["init"]) ? frame["init"] : {};
          const body = parseBody(init["body"]);
          if (id === null) return chat.onMessage?.(connection, message) ?? false;
          if (body["trigger"] === "regenerate-message") {
            send(connection, { type: CHAT_RESPONSE, id, body: "", done: true, outcome: "skipped" });
            return true;
          }
          if (!(await admit(connection, body, id, deps))) return true;
          const unarchived = withoutArchived(body["messages"], deps);
          if (unarchived === null) {
            send(connection, { type: CHAT_RESPONSE, id, body: "", done: true, outcome: "skipped" });
            return true;
          }
          const attachments = parseChatAttachments(body[CHAT_ATTACHMENTS_FIELD]);
          if (attachments === null) {
            await rejectFrame(connection, id, deps, "invalid_attachments");
            return true;
          }
          const mentionIds = parseSkillMentionIds(body[CHAT_SKILL_MENTIONS_FIELD]);
          const skillRefs = mentionIds === null ? null : deps.resolveSkillMentions(mentionIds);
          if (skillRefs === null) {
            await rejectFrame(connection, id, deps, "invalid_skill_mentions");
            return true;
          }
          // 回复目标（SIG-250）：只认服务端拍下的快照；目标不在线程里就按普通消息发（不拒收整条）
          const replyToId = parseReplyTo(body[CHAT_REPLY_TO_FIELD]);
          if (replyToId !== null) {
            const messageId = lastUserMessageId(unarchived);
            const target =
              messageId === null ? null : await deps.replyTarget(replyToId).catch(() => null);
            if (messageId !== null && target !== null) {
              deps.recordReply({
                messageId,
                replyToMessageId: replyToId,
                author: target.author,
                excerpt: target.excerpt,
              });
            }
          }
          const {
            [CHAT_SESSION_TOKEN_FIELD]: _token,
            [CHAT_ATTACHMENTS_FIELD]: _attachments,
            [CHAT_SKILL_MENTIONS_FIELD]: _mentions,
            [CHAT_REPLY_TO_FIELD]: _reply,
            clientTools: _tools,
            ...rest
          } = body;
          rest["messages"] = unarchived;
          rest["messages"] = withMessageMetadata(rest["messages"], attachments, skillRefs);
          // 粘进来的 webhook 地址（ADR-0305 §10）：落库、进模型之前换成占位，那条消息打标记（两壳出「建议重新生成」提示）
          rest["messages"] = redactWebhookAddressesInMessages(rest["messages"]);
          const forwarded = JSON.stringify({
            ...frame,
            init: { ...init, body: JSON.stringify(rest) },
          });
          return chat.onMessage?.(connection, forwarded) ?? false;
        }
        default:
          return chat.onMessage?.(connection, message) ?? false;
      }
    },
  };
}

/**
 * `rpc` 帧作答：只认 `loadOlder` / `react` / `edit` / `remove`，入参 zod 校验；失败也回 rpc 错误形状，
 * 客户端的 `call()` 不挂到超时。
 */
async function answerRpc(
  connection: Connection,
  frame: Record<string, unknown>,
  deps: ChatGateDeps,
): Promise<void> {
  const id = frame["id"];
  if (typeof id !== "string") return;
  const fail = (error: string) => send(connection, { type: RPC, id, success: false, error });
  if (frame["method"] === EDIT_METHOD) {
    const args = EditArgsSchema.safeParse(frame["args"]);
    if (!args.success) return fail("invalid_args");
    try {
      const result = await deps.edit(args.data.messageId, args.data.text);
      if (!result.ok) return fail(result.error);
      send(connection, { type: RPC, id, success: true, done: true, result: { ok: true } });
    } catch {
      console.error(JSON.stringify({ event: "message_edit_failed" }));
      fail("internal");
    }
    return;
  }
  if (frame["method"] === REMOVE_METHOD) {
    const args = RemoveArgsSchema.safeParse(frame["args"]);
    if (!args.success) return fail("invalid_args");
    try {
      const result = await deps.remove(args.data.messageId);
      if (!result.ok) return fail(result.error);
      send(connection, { type: RPC, id, success: true, done: true, result: { ok: true } });
    } catch {
      console.error(JSON.stringify({ event: "message_remove_failed" }));
      fail("internal");
    }
    return;
  }
  if (frame["method"] === REACT_METHOD) {
    const args = ReactArgsSchema.safeParse(frame["args"]);
    if (!args.success) return fail("invalid_args");
    const emoji = normalizeReactionEmoji(args.data.emoji);
    if (emoji === null) return fail("invalid_args");
    try {
      const result = await deps.react(args.data.messageId, emoji);
      if (!result.ok) return fail(result.error);
      send(connection, {
        type: RPC,
        id,
        success: true,
        done: true,
        result: { active: result.active },
      });
    } catch {
      console.error(JSON.stringify({ event: "reaction_toggle_failed" }));
      fail("internal");
    }
    return;
  }
  if (frame["method"] !== LOAD_OLDER_METHOD) return fail("unknown_method");
  const args = LoadOlderArgsSchema.safeParse(frame["args"]);
  if (!args.success) return fail("invalid_args");
  try {
    const result = await deps.loadOlder(args.data.beforeId, args.data.limit);
    if (result === null) return fail("cursor_not_found");
    send(connection, { type: RPC, id, success: true, done: true, result });
  } catch {
    console.error(JSON.stringify({ event: "load_older_failed" }));
    fail("internal");
  }
}

/** 会话 + 模型接入两道闸；不放行时已经处理完连接（断开或回拒绝帧）。 */
async function admit(
  connection: Connection,
  body: Record<string, unknown>,
  requestId: string,
  deps: ChatGateDeps,
): Promise<boolean> {
  const token = body[CHAT_SESSION_TOKEN_FIELD];
  const check =
    typeof token === "string" && token !== "" ? await deps.verifySession(token) : "invalid";
  if (check === "invalid") {
    connection.close(BOT_WS_CLOSE.sessionInvalid, "SESSION_INVALID");
    return false;
  }
  if (check === "valid" && (await deps.access()) !== "ok") {
    connection.close(BOT_WS_CLOSE.accessRevoked, "ACCESS_REVOKED");
    return false;
  }
  const rejection: { readonly reason: ChatRejectReason; readonly resetsAt: string | null } | null =
    check === "unavailable"
      ? { reason: "service_unavailable", resetsAt: null }
      : await deps.accessReject();
  if (rejection === null) return true;
  send(connection, { type: CHAT_MESSAGES, messages: await deps.transcript() });
  send(connection, {
    type: CHAT_RESPONSE,
    id: requestId,
    body: rejection.reason,
    done: true,
    outcome: "error",
    error: true,
    ...(rejection.resetsAt === null ? {} : { [CHAT_REJECT_RESETS_AT_FIELD]: rejection.resetsAt }),
  });
  return false;
}

/** 附件 / 点名不合法：同模型接入闸，撤掉客户端乐观插入的那条消息，done 帧回错误（不产生 Run）。 */
async function rejectFrame(
  connection: Connection,
  requestId: string,
  deps: ChatGateDeps,
  code: "invalid_attachments" | "invalid_skill_mentions",
): Promise<void> {
  send(connection, { type: CHAT_MESSAGES, messages: await deps.transcript() });
  send(connection, {
    type: CHAT_RESPONSE,
    id: requestId,
    body: code,
    done: true,
    outcome: "error",
    error: true,
  });
}

/**
 * 剥掉已在冷归档里的消息（同 Think 对热尾里已有 id 的处理：已落过的跳过，不写行）。剥完一条不剩 → null，调用方回 `skipped`
 *（不调模型、不产生 Run）。不是数组原样返回，交给 ThinkChat 自己判。
 */
function withoutArchived(messages: unknown, deps: ChatGateDeps): unknown {
  if (!Array.isArray(messages)) return messages;
  const list: unknown[] = messages;
  const fresh = list.filter(
    (message) =>
      !(isRecord(message) && typeof message["id"] === "string" && deps.isArchived(message["id"])),
  );
  return list.length > 0 && fresh.length === 0 ? null : fresh;
}

/**
 * 校验后重建的附件与钉住版本的点名写进最后一条用户消息的 metadata（覆盖客户端自带的同名键，不信任客户端形状）。两者都没有 → 只剔掉客户端自带的
 * `skillRefs`（点名只认服务端钉的版本），其余 metadata 原样。
 */
function withMessageMetadata(
  messages: unknown,
  attachments: readonly ChatAttachment[],
  skillRefs: readonly SkillRef[],
): unknown {
  if (!Array.isArray(messages)) return messages;
  const list: unknown[] = messages;
  const at = list.findLastIndex((m) => isRecord(m) && m["role"] === "user");
  if (at === -1) return list;
  return list.map((message, index) => {
    if (index !== at || !isRecord(message)) return message;
    if (attachments.length === 0 && skillRefs.length === 0) {
      if (!isRecord(message["metadata"])) return message;
      const {
        [MESSAGE_SKILL_REFS_METADATA_KEY]: _forgedSkills,
        [MESSAGE_REPLY_METADATA_KEY]: _forgedReply,
        [MESSAGE_REACTIONS_METADATA_KEY]: _forgedReactions,
        [MESSAGE_EDITED_AT_METADATA_KEY]: _forgedEdited,
        [MESSAGE_REMOVED_METADATA_KEY]: _forgedRemoved,
        ...kept
      } = message["metadata"];
      return { ...message, metadata: kept };
    }
    return {
      ...message,
      metadata: {
        ...(attachments.length === 0 ? {} : { [MESSAGE_ATTACHMENTS_METADATA_KEY]: attachments }),
        ...(skillRefs.length === 0 ? {} : { [MESSAGE_SKILL_REFS_METADATA_KEY]: skillRefs }),
      },
    };
  });
}

/** 帧 body 上的回复目标：非空字符串、≤ 256（与 `loadOlder` 的 id 同界）；坏形状按「没有回复」处理。 */
function parseReplyTo(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  return typeof value === "string" && value !== "" && value.length <= 256 ? value : null;
}

/** 最后一条用户消息的 id（回复快照挂在它下面）；没有 → null。 */
function lastUserMessageId(messages: unknown): string | null {
  if (!Array.isArray(messages)) return null;
  const at = messages.findLastIndex((message) => isRecord(message) && message["role"] === "user");
  if (at === -1) return null;
  const id = (messages[at] as Record<string, unknown>)["id"];
  return typeof id === "string" && id !== "" ? id : null;
}

function send(connection: Connection, frame: Record<string, unknown>): void {
  connection.send(JSON.stringify(frame));
}

function parseFrame(raw: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    return isRecord(parsed) && typeof parsed["type"] === "string" ? parsed : null;
  } catch {
    return null;
  }
}

function parseBody(body: unknown): Record<string, unknown> {
  if (typeof body !== "string" || body === "") return {};
  try {
    const parsed: unknown = JSON.parse(body);
    return isRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * ThinkChat 写给某条连接的线程快照帧（`cf_agent_chat_messages`）经这里交给 `threadFrame` 换成真正发出的那一帧
 * （`sigla_thread_sync` / `sigla_thread_delta`，回 null = 不发；审批回执经增量帧进外置 store，Think transcript 本身不含回执，
 * `attachApprovalReceipts`）。ThinkChat 推快照的每一处（connect / placed / finish / 闸拒收）都经这里，快照帧原地替换、
 * 不改帧序（FINDINGS P6：connect 快照先于续流邀请）。其它帧原样。
 */
export function threadConnection(
  connection: Connection,
  deps: {
    readonly threadFrame: (frame: Record<string, unknown>, messages: unknown[]) => string | null;
  },
): Connection {
  return new Proxy(connection, {
    // 连接是 workerd 原生对象：getter / 方法都得以原对象为 this（以 Proxy 为 receiver 会 Illegal invocation）。
    get(target, property) {
      if (property === "send") {
        return (data: string) => {
          const rewritten = rewriteThreadFrame(data, deps.threadFrame);
          if (rewritten !== null) target.send(rewritten);
        };
      }
      const value: unknown = Reflect.get(target, property);
      return typeof value === "function"
        ? (value as (...args: unknown[]) => unknown).bind(target)
        : value;
    },
  });
}

/** 线程快照帧 → `threadFrame` 的结果（null = 不发）；其它帧原样。 */
function rewriteThreadFrame(
  data: string,
  threadFrame: (frame: Record<string, unknown>, messages: unknown[]) => string | null,
): string | null {
  if (typeof data !== "string" || !data.includes(CHAT_MESSAGES)) return data;
  const frame = parseFrame(data);
  if (frame === null || frame["type"] !== CHAT_MESSAGES || !Array.isArray(frame["messages"])) {
    return data;
  }
  return threadFrame(frame, frame["messages"]);
}
