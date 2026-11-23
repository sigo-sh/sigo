// 私信 → 统一消息视图（ADR-0365 §2，SIG-243 / SIG-246）：把会话 store（已落库消息 + 待发送队列）投影成
// `@sigla/chat-kernel` 的 `ChatMessageView`，界面从此看不到 wire 类型。合并待发队列与「未送达按入队时刻插回原位」
// 的逻辑在这里一次算完（SIG-246 收口：删掉 mobile 专用的 `DmThreadItem` 读模型）。
// 「能做哪些操作」在这里按领域不变量算（15 分钟编辑 / 撤回时限、请求锁定、对方注销只读），kernel 只定词表。
// 正文 entity 走 wire（SIG-249）；存量消息没有 entities → 投影时按正文现算外链（不迁数据）。请求态不出链接（不可点，SIGLA-2137）。
import {
  chatSeqUnreadRuleFor,
  richTextFromPlain,
  type ChatAction,
  type ChatAttachment,
  type ChatContent,
  type ChatMessageView,
  type ChatUnreadRule,
  type Entity,
} from "@sigla/chat-kernel";
import type { ConversationStoreState } from "@sigla/conversation-store";

import { parseDmCard, type DmCard } from "../../domain/dm/dmCard";
import {
  dmChatEntitiesOf,
  dmLinkEntitiesOf,
  dmWireEntitiesOf,
  type DmWireEntity,
} from "../../domain/dm/dmEntities";
import { isDmImageOnlyBody, type DmImageMime } from "../../domain/dm/dmMedia";
import { dmMessageActionOpen } from "../../domain/dm/messageActions";
import { CARD_KINDS, type CardKind } from "../../domain/social.types";
import type { ChannelMessageView } from "../../domain/value-objects/channelSyncProtocol";
import {
  chatAttachmentOf,
  chatReplyRefOf,
  isDmImageMime,
  outboxStatusOf,
  reactionsOf,
  removedOf,
  underReviewOf,
} from "../chat/projectionParts";
import {
  dmOutgoingAttachmentsOf,
  dmOutgoingBodyOf,
  dmOutgoingCardOf,
  dmOutgoingEntitiesOf,
  dmUndeliveredReasonOf,
  type DmOutgoingAttachment,
  type DmUndeliveredReason,
} from "./dmOutgoing";

/** 私信卡片的 kind 前缀（`social/position` …）：壳按它把分享卡渲染器注册进 `CardSlot`。 */
const DIRECT_CARD_KIND_PREFIX = "social/";

/** 私信投影会产出的全部卡片 kind（壳逐个注册进 `CardSlot`）。 */
export const DIRECT_CHAT_CARD_KINDS: readonly string[] = CARD_KINDS.map(
  (kind) => `${DIRECT_CARD_KIND_PREFIX}${kind}`,
);

/** 一条消息上的图片（SIGLA-2144）：`localUri` 只给待发送气泡预览（服务端消息恒 null）。 */
export interface DmAttachmentItem {
  readonly position: number;
  readonly mime: DmImageMime;
  readonly width: number | null;
  readonly height: number | null;
  readonly localUri: string | null;
  /**
   * 群消息的图（SIGLA-2294）：从群图片端口取源（`url` = 服务端签出的公开读路径，null = 走会话读）。
   * 私信恒缺省。
   */
  readonly group?: { readonly groupId: string; readonly url: string | null };
}

/** 投影时的会话上下文：观看者 + 外链是否可点（会话已接受）。 */
export interface DirectChatContext {
  readonly selfId: string;
  /** 请求态（收到或发出）链接保持纯文本、不出 link entity。 */
  readonly linksEnabled: boolean;
}

/**
 * 一条正文的 entity：wire 给了就用 wire（存量消息缺省 → 现算外链）；请求态去掉 link（不可点）。
 * 来处的 mention 在这里补 `self`（kernel 只加观看者视角的标记，wire 不带）。
 */
function entitiesOf(
  body: string,
  wire: readonly DmWireEntity[] | undefined,
  context: DirectChatContext,
): Entity[] {
  const entities: Entity[] =
    wire === undefined ? dmLinkEntitiesOf(body) : dmChatEntitiesOf(wire, context.selfId);
  return entities.filter((entity) => context.linksEnabled || entity.kind !== "link");
}

function cardOf(
  kind: CardKind | null,
  ref: string | null,
  payloadJson: string | null,
): DmCard | null {
  if (kind === null || ref === null || payloadJson === null) return null;
  try {
    const parsed = parseDmCard(kind, ref, JSON.parse(payloadJson));
    return parsed.ok ? parsed.card : null;
  } catch {
    return null;
  }
}

function replyOf(
  message: ChannelMessageView,
  bySeq: ReadonlyMap<number, ChannelMessageView>,
): ChatMessageView["replyTo"] {
  if (message.replyToSeq === null) return null;
  const target = bySeq.get(message.replyToSeq);
  return chatReplyRefOf(
    target === undefined
      ? undefined
      : {
          id: target.id,
          senderId: target.senderId,
          body: target.body,
          deleted: target.deletedAt !== null,
        },
  );
}

/** 一条服务端私信 → 统一视图。 */
function serverChatMessageOf(
  message: ChannelMessageView,
  bySeq: ReadonlyMap<number, ChannelMessageView>,
  context: DirectChatContext,
): ChatMessageView {
  // 运营删除按墓碑画（SIGLA-2344）；待审的正文已由服务端按观看者折叠，壳按 `underReview` 选文案。
  const removed = removedOf(message);
  const content: ChatContent[] = [];
  if (removed === null) {
    // 坏载荷的卡片也给出 kind（payload = null），渲染器画「卡片不可用」占位。
    if (message.cardKind !== null)
      content.push({
        type: "card",
        kind: `${DIRECT_CARD_KIND_PREFIX}${message.cardKind}`,
        payload: cardOf(message.cardKind, message.cardRef, message.cardPayloadJson),
      });
    // 旧版本落盘的本地副本没有 `attachments` / `reactions` 字段：按空读，等 WS 握手补齐（ADR-0230 副本向前兼容）。
    if ((message.attachments ?? []).length > 0)
      content.push({
        type: "attachments",
        items: (message.attachments ?? []).map(chatAttachmentOf),
      });
    const body = isDmImageOnlyBody(message.body) ? null : message.body;
    if (body !== null)
      content.push({
        type: "text",
        text: richTextFromPlain(body, entitiesOf(body, message.entities, context)),
      });
  }
  return {
    id: message.id,
    seq: message.seq,
    author: { kind: "human", id: message.senderId },
    content,
    replyTo: replyOf(message, bySeq),
    reactions: removed === null ? reactionsOf(message.reactions ?? [], context.selfId) : [],
    status: "sent",
    statusReason: null,
    edited: message.editedAt !== null,
    removed,
    underReview: underReviewOf(message, context.selfId, removed),
    createdAt: message.createdAt,
  };
}

/** 一条待发送 / 被拒 / 未送达的本地行 → 统一视图（没有 seq，不能编辑 / 回复 / 加表情）。 */
function outboxChatMessageOf(
  entry: ConversationStoreState<ChannelMessageView, number>["conversation"]["outbox"][number],
  context: DirectChatContext,
): ChatMessageView {
  const outgoingAttachments = dmOutgoingAttachmentsOf(entry);
  const outgoingBody = dmOutgoingBodyOf(entry);
  const outgoingCard = dmOutgoingCardOf(entry);
  const content: ChatContent[] = [];
  if (outgoingCard !== null)
    content.push({
      type: "card",
      kind: `${DIRECT_CARD_KIND_PREFIX}${outgoingCard.kind}`,
      payload: outgoingCard,
    });
  if (outgoingAttachments.length > 0)
    content.push({
      type: "attachments",
      items: outgoingAttachments.map((attachment, position) =>
        chatAttachmentOf({ ...attachment, position }),
      ),
    });
  const body =
    outgoingCard !== null
      ? null
      : outgoingBody === "" && outgoingAttachments.length > 0
        ? null
        : outgoingBody;
  const outgoingEntities = dmWireEntitiesOf(dmOutgoingEntitiesOf(entry));
  if (body !== null && body !== "")
    content.push({
      type: "text",
      text: richTextFromPlain(
        body,
        entitiesOf(
          body,
          outgoingEntities.length === 0
            ? undefined
            : [...outgoingEntities, ...dmLinkEntitiesOf(body)],
          context,
        ),
      ),
    });
  const statusReason: DmUndeliveredReason | null =
    entry.status === "rejected" ? dmUndeliveredReasonOf(entry.error) : null;
  return {
    id: entry.messageId,
    seq: null,
    author: { kind: "human", id: context.selfId },
    content,
    replyTo: null,
    reactions: [],
    status: outboxStatusOf(entry.status),
    statusReason,
    edited: false,
    removed: null,
    underReview: null,
    createdAt: new Date(entry.queuedAt).toISOString(),
  };
}

/**
 * 未送达（终态拒收）的条目按入队时刻插回原位：它不是「最新的一条」——之后可能又有送达的消息
 *（解除屏蔽后再发）。待发送 / 失败的乐观条目仍追加在末尾（它们天然是最新的）。
 * 只比 ISO 时刻：客户端时钟偏差最多影响这一条的位置，不影响收发顺序。
 */
function withUndeliveredInPlace(items: readonly ChatMessageView[]): ChatMessageView[] {
  const undelivered = items.filter((item) => item.status === "rejected");
  if (undelivered.length === 0) return [...items];
  const placed = items.filter((item) => item.status !== "rejected");
  for (const item of undelivered) {
    const at = placed.findIndex(
      (candidate) =>
        candidate.status !== "sending" &&
        candidate.status !== "failed" &&
        candidate.createdAt > item.createdAt,
    );
    if (at === -1) placed.push(item);
    else placed.splice(at, 0, item);
  }
  return placed;
}

/** 整条私信会话（服务端消息按会话序 + 队列里未回显的乐观行）→ 统一视图。 */
export function directChatMessagesOf(
  state: ConversationStoreState<ChannelMessageView, number>,
  context: DirectChatContext,
): ChatMessageView[] {
  const bySeq = new Map(state.conversation.messages.map((message) => [message.seq, message]));
  const messages = new Map<string, ChatMessageView>();
  for (const message of state.conversation.messages)
    messages.set(message.id, serverChatMessageOf(message, bySeq, context));
  for (const entry of state.conversation.outbox) {
    if (messages.has(entry.messageId)) continue;
    messages.set(entry.messageId, outboxChatMessageOf(entry, context));
  }
  return withUndeliveredInPlace([...messages.values()]);
}

/** 算操作时用的会话状态。 */
export interface DirectChatActionContext {
  readonly selfId: string;
  readonly nowMs: number;
  /** 对方已注销：只读，回复 / 表情 / 编辑都不可用（撤回是清除，仍可）。 */
  readonly readOnly: boolean;
  /** 发出的请求已用掉那一条：发不出新消息，回复入口收起。 */
  readonly sendLocked: boolean;
}

/**
 * 一条私信此刻能做的操作（ADR-0252 §5 / §12）：
 * 未送达 → 只能删本地记录；发送失败 → 重发；发送中 / 已撤回 → 无；
 * 已送达 → 表情 / 回复 / 举报，自己的 15 分钟内还能编辑（有正文才行）与撤回。
 */
export function directChatActionsOf(
  message: ChatMessageView,
  context: DirectChatActionContext,
): ChatAction[] {
  if (message.removed !== null) return [];
  if (message.status === "rejected") return ["discard"];
  if (message.status === "failed") return ["retry"];
  if (message.status !== "sent" || message.seq === null) return [];
  const mine = message.author.id === context.selfId;
  const open = mine && dmMessageActionOpen(message.createdAt, context.nowMs);
  const hasText = message.content.some((block) => block.type === "text");
  const actions: ChatAction[] = [];
  if (!context.readOnly && message.underReview !== "hidden") actions.push("react");
  if (!context.readOnly && !context.sendLocked) actions.push("reply");
  if (open && hasText && !context.readOnly && message.underReview === null) actions.push("edit");
  if (open) actions.push("remove");
  actions.push("report");
  return actions;
}

/** 私信列表的未读规则：对方发的、seq 大于本人 `last_read_seq`；乐观消息（无 seq）恒不算。 */
export function directChatUnreadRuleFor(selfId: string): ChatUnreadRule<number> {
  return chatSeqUnreadRuleFor(
    (message) =>
      message.author.kind === "human" && message.author.id !== selfId && message.seq !== null,
  );
}

/**
 * 壳的 `CardSlot` 渲染器拿到的是 `unknown` 载荷：按私信卡片的判别字段收窄（投影只会放 `DmCard` 或 null）。
 */
export function directChatCardOf(payload: unknown): DmCard | null {
  if (typeof payload !== "object" || payload === null) return null;
  if (!("kind" in payload) || !("ref" in payload) || !("payload" in payload)) return null;
  const parsed = parseDmCard(payload.kind, payload.ref, payload.payload);
  return parsed.ok ? parsed.card : null;
}

/** 统一视图的附件块 → 私信图片读模型（取图走私信媒体端口要 `DmImageMime`；不认识的类型不画）。 */
export function directChatAttachmentsOf(items: readonly ChatAttachment[]): DmAttachmentItem[] {
  return items.flatMap((item) => (isDmImageMime(item.mime) ? [{ ...item, mime: item.mime }] : []));
}

/** 待发送队列里的图片票据（`useDirectConversation.thread.send` 的 `A` 槽）。 */
export type DirectChatAttachment = DmOutgoingAttachment;
