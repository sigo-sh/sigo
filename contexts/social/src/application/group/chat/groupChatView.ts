// 群频道 → 统一消息视图（ADR-0365 §2 / SIG-245）：把 store 里的 `GroupMessageView` 与待发送队列里还没回显的乐观行投影成
// `@sigla/chat-kernel` 的 `ChatMessageView`，web 群页从此看不到 `DmThreadItem`。服务端给的 mention / link 区间转成 entity；
// 作者角色、系统消息种类、审核态、发送拒收的原因都作为社会来源的扩展字段挂在视图上，界面只渲染不算。
// 「能做哪些操作」按群角色与编辑时限在这里算（kernel 只定词表），访客只留举报两项。
import {
  chatSeqUnreadRuleFor,
  richTextFromPlain,
  type ChatAction,
  type ChatContent,
  type ChatDraft,
  type ChatMessageView,
  type ChatThreadModel,
  type ChatUnreadRule,
  type Entity,
} from "@sigla/chat-kernel";
import type { ConversationStoreState } from "@sigla/conversation-store";

import { groupRejectionHidesBody } from "../../../domain/calculators/groupSendRejection";
import type { GroupOrigin, GroupRole } from "../../../domain/social.types";
import {
  groupEditWindowOpen,
  type GroupCashtagEntity,
  type GroupMentionEntity,
  type GroupMessageView,
  type GroupRpcError,
} from "../../../domain/value-objects/groupProtocol";
import {
  chatAttachmentOf,
  chatReplyRefOf,
  isDmImageMime,
  outboxStatusOf,
  reactionsOf,
  removedOf,
  underReviewOf,
} from "../../chat/projectionParts";
import type { DmAttachmentItem } from "../../dm/directChatView";
import type { DmOutgoingAttachment } from "../../dm/dmOutgoing";
import {
  groupOutgoingAttachmentsOf,
  groupOutgoingCardOf,
  groupOutgoingCashtagsOf,
  groupOutgoingMentionsOf,
  groupOutgoingPayloadOf,
  groupSendFailureOf,
  type GroupSendFailure,
} from "../send/groupOutgoing";

/** 群卡片的 kind 前缀（`social/position` …）：壳按它把分享卡渲染器注册进 `CardSlot`。 */
const GROUP_CARD_KIND_PREFIX = "social/";

/** 统一视图上的群扩展：系统消息种类、发送拒收的原因、可直接取图的附件。 */
export interface GroupChatMessageView extends ChatMessageView {
  readonly author: ChatMessageView["author"] & { readonly role?: GroupRole };
  /** 系统消息种类（rules / raid）；普通消息 = null。 */
  readonly systemKind: "rules" | "raid" | null;
  /** 发送被拒的原因（只有本地失败行有）；普通消息 = null。 */
  readonly sendRejection: GroupSendFailure | null;
  /** 已归一成壳可直接取图的附件（服务端消息带群来源，乐观消息带本地预览）。 */
  readonly attachmentItems: readonly DmAttachmentItem[];
}

/** 群投影的会话上下文：观看者是谁（访客 = ""）、群 ID、群规正文（系统消息画它）。 */
export interface GroupChatContext {
  readonly selfId: string;
  readonly groupId: string;
  readonly rules: string | null;
}

function mentionEntityOf(entity: GroupMentionEntity, selfId: string): Entity {
  if (entity.kind === "all")
    return {
      kind: "mention",
      start: entity.start,
      end: entity.end,
      target: { kind: "all" },
      self: true,
    };
  return {
    kind: "mention",
    start: entity.start,
    end: entity.end,
    target: { kind: "user", id: entity.userId },
    self: entity.userId === selfId,
  };
}

function entitiesOf(
  mentions: readonly GroupMentionEntity[] | undefined,
  cashtags: readonly GroupCashtagEntity[] | undefined,
  links:
    readonly { readonly start: number; readonly end: number; readonly href: string }[] | undefined,
  selfId: string,
): Entity[] {
  return [
    ...(mentions ?? []).map((entity) => mentionEntityOf(entity, selfId)),
    ...(cashtags ?? []).map((cashtag) => ({
      kind: "cashtag" as const,
      start: cashtag.start,
      end: cashtag.end,
      symbol: cashtag.symbol,
    })),
    ...(links ?? []).map((link) => ({
      kind: "link" as const,
      start: link.start,
      end: link.end,
      href: link.href,
    })),
  ];
}

function serverAttachmentItemsOf(message: GroupMessageView, groupId: string): DmAttachmentItem[] {
  return message.attachments.flatMap((attachment) =>
    isDmImageMime(attachment.mime)
      ? [
          {
            position: attachment.position,
            mime: attachment.mime,
            width: attachment.width,
            height: attachment.height,
            localUri: null,
            group: { groupId, url: attachment.url },
          },
        ]
      : [],
  );
}

function authorOf(message: GroupMessageView): GroupChatMessageView["author"] {
  if (message.kind === "system") return { kind: "system", id: message.senderId };
  return {
    kind: "human",
    id: message.senderId,
    ...(message.senderRole === null || message.senderRole === undefined
      ? {}
      : { role: message.senderRole }),
  };
}

function serverContentOf(
  message: GroupMessageView,
  context: GroupChatContext,
  hidden: boolean,
): ChatContent[] {
  if (hidden || message.kind === "system") return [];
  const content: ChatContent[] = [];
  const cardKind = message.cardKind ?? message.card?.kind ?? null;
  // 坏载荷的卡片也给出 kind（payload = null），渲染器画「卡片不可用」占位。
  if (cardKind !== null)
    content.push({
      type: "card",
      kind: `${GROUP_CARD_KIND_PREFIX}${cardKind}`,
      payload: message.card,
    });
  if (message.attachments.length > 0)
    content.push({
      type: "attachments",
      items: message.attachments.map(chatAttachmentOf),
    });
  if (message.body !== null && message.body !== "")
    content.push({
      type: "text",
      text: richTextFromPlain(
        message.body,
        entitiesOf(message.mentions, message.cashtags, message.links, context.selfId),
      ),
    });
  return content;
}

function systemContentOf(
  message: GroupMessageView,
  context: GroupChatContext,
  kind: "rules" | "raid",
): ChatContent[] {
  if (kind === "raid") return [];
  const text = context.rules ?? message.body ?? "";
  if (text === "") return [];
  return [{ type: "text", text: richTextFromPlain(text) }];
}

/** 一条服务端群消息 → 统一视图。`bySeq` 用来把引用目标的序换成消息 id。 */
function serverChatMessageOf(
  message: GroupMessageView,
  bySeq: ReadonlyMap<number, GroupMessageView>,
  context: GroupChatContext,
): GroupChatMessageView {
  const removed = removedOf(message);
  const underReview = underReviewOf(message, context.selfId, removed);
  const systemKind = message.kind === "system" ? (message.systemKind ?? "rules") : null;
  const reply = message.replyTo ?? null;
  return {
    id: message.id,
    seq: message.seq,
    author: authorOf(message),
    content:
      removed !== null
        ? []
        : systemKind !== null
          ? systemContentOf(message, context, systemKind)
          : serverContentOf(message, context, underReview === "hidden"),
    replyTo:
      reply === null
        ? null
        : chatReplyRefOf({
            id: bySeq.get(reply.seq)?.id ?? null,
            senderId: reply.senderId,
            body: reply.body,
            deleted: reply.deleted,
          }),
    reactions: removed === null ? reactionsOf(message.reactions, context.selfId) : [],
    status: "sent",
    statusReason: null,
    edited: message.editedAt !== null,
    removed,
    underReview,
    createdAt: message.createdAt,
    systemKind,
    sendRejection: null,
    attachmentItems:
      removed === null && systemKind === null
        ? serverAttachmentItemsOf(message, context.groupId)
        : [],
  };
}

function outboxContentOf(
  entry: ConversationStoreState<GroupMessageView, number>["conversation"]["outbox"][number],
  context: GroupChatContext,
  hidden: boolean,
): ChatContent[] {
  if (hidden) return [];
  const payload = groupOutgoingPayloadOf(entry);
  const attachments = groupOutgoingAttachmentsOf(entry);
  const content: ChatContent[] = [];
  const card = groupOutgoingCardOf(entry);
  if (card !== null)
    content.push({
      type: "card",
      kind: `${GROUP_CARD_KIND_PREFIX}${card.kind}`,
      payload: card,
    });
  if (attachments.length > 0)
    content.push({
      type: "attachments",
      items: attachments.map((attachment, position) =>
        chatAttachmentOf({ ...attachment, position }),
      ),
    });
  if (payload.body !== "")
    content.push({
      type: "text",
      text: richTextFromPlain(
        payload.body,
        entitiesOf(
          groupOutgoingMentionsOf(entry),
          groupOutgoingCashtagsOf(entry),
          undefined,
          context.selfId,
        ),
      ),
    });
  return content;
}

/** 一条待发送 / 被拒的本地行 → 统一视图（没有 seq，不能编辑 / 回复 / 加表情）。 */
function outboxChatMessageOf(
  entry: ConversationStoreState<GroupMessageView, number>["conversation"]["outbox"][number],
  context: GroupChatContext,
): GroupChatMessageView {
  const payload = groupOutgoingPayloadOf(entry);
  const failure =
    entry.status === "failed" || entry.status === "rejected"
      ? groupSendFailureOf(entry.error)
      : null;
  const hidden = failure !== null && groupRejectionHidesBody(failure.code);
  const attachments = groupOutgoingAttachmentsOf(entry);
  return {
    id: entry.messageId,
    seq: null,
    author: { kind: "human", id: context.selfId },
    content: outboxContentOf(entry, context, hidden),
    replyTo:
      payload.replyToSeq === undefined
        ? null
        : { id: null, authorId: "", excerpt: null, removed: false },
    reactions: [],
    status: outboxStatusOf(entry.status),
    statusReason: failure?.code ?? null,
    edited: false,
    removed: null,
    underReview: null,
    createdAt: new Date(entry.queuedAt).toISOString(),
    systemKind: null,
    sendRejection: failure,
    attachmentItems: attachments.flatMap((attachment, position) =>
      isDmImageMime(attachment.mime)
        ? [
            {
              position,
              mime: attachment.mime,
              width: attachment.width,
              height: attachment.height,
              localUri: attachment.localUri ?? null,
            },
          ]
        : [],
    ),
  };
}

/**
 * 一个频道的列表：store 里已落库的消息按会话序，之后接待发送队列里还没回显的（按入队顺序）。
 * 与服务端同 seq 的乐观行让位给服务端消息。
 */
export function groupChatMessagesOf(
  state: ConversationStoreState<GroupMessageView, number>,
  context: GroupChatContext,
): GroupChatMessageView[] {
  const messages = new Map<string, GroupChatMessageView>();
  const bySeq = new Map<number, GroupMessageView>();
  for (const message of state.conversation.messages) bySeq.set(message.seq, message);
  for (const message of state.conversation.messages)
    messages.set(message.id, serverChatMessageOf(message, bySeq, context));
  for (const entry of state.conversation.outbox) {
    if (messages.has(entry.messageId)) continue;
    messages.set(entry.messageId, outboxChatMessageOf(entry, context));
  }
  return [...messages.values()];
}

/** 算操作时用的会话状态：角色、编辑时限的时钟、是否登录。 */
export interface GroupChatActionContext {
  readonly selfId: string;
  readonly nowMs: number;
  /** null = 未加入的访客（只给举报；未登录则什么都不给）。 */
  readonly role: GroupRole | null;
  readonly signedIn: boolean;
  /** moderator 及以上（置顶 / 处置）。 */
  readonly canModerate: boolean;
}

/**
 * 一条群消息此刻能做的操作：成员可回应 / 回复 / 举报，自己的 15 分钟内可编辑、随时可删除；
 * staff 另可置顶任何消息、处置别人的消息。访客（已登录）只有举报两项。本地失败行不给菜单（拒绝行走插槽）。
 */
export function groupChatActionsOf(
  message: ChatMessageView,
  context: GroupChatActionContext,
): ChatAction[] {
  if (message.author.kind === "system" || message.removed !== null) return [];
  if (message.status !== "sent" || message.seq === null) return [];
  const mine = message.author.id === context.selfId;
  if (context.role === null)
    return context.signedIn ? ["report", ...(mine ? [] : ["report-author" as const])] : [];
  const actions: ChatAction[] = [];
  if (message.underReview !== "hidden") actions.push("react");
  actions.push("reply");
  const hasText = message.content.some((block) => block.type === "text");
  if (
    mine &&
    hasText &&
    message.underReview === null &&
    groupEditWindowOpen(message.createdAt, context.nowMs)
  )
    actions.push("edit");
  if (mine) actions.push("remove");
  if (context.canModerate) actions.push("pin");
  if (context.canModerate && !mine) actions.push("moderate");
  actions.push("report");
  if (!mine) actions.push("report-author");
  return actions;
}

/** 群列表的未读规则：别人发的、seq 大于本人 `last_read_seq`；乐观消息（无 seq）恒不算。 */
export function groupChatUnreadRuleFor(selfId: string): ChatUnreadRule<number> {
  return chatSeqUnreadRuleFor(
    (message) =>
      message.author.kind === "human" && message.author.id !== selfId && message.seq !== null,
  );
}

/** 界面向一条群会话要的全部东西（结构同 `ChatThreadModel`，`items` / `send` / 写操作换成群版本）。 */
export interface GroupChatThreadModel extends Omit<
  ChatThreadModel<number, DmOutgoingAttachment>,
  "items" | "send" | "react" | "edit" | "remove"
> {
  readonly items: readonly GroupChatMessageView[];
  readonly send: (draft: ChatDraft<DmOutgoingAttachment>) => boolean;
  readonly react: (messageId: string, emoji: string) => Promise<GroupRpcError | null>;
  /** 原地改一条：与 `send` 同一份草稿形状，mention / cashtag 随区间带过去（SIG-255）。 */
  readonly edit: (
    messageId: string,
    draft: ChatDraft<DmOutgoingAttachment>,
  ) => Promise<GroupRpcError | null>;
  readonly remove: (messageId: string) => Promise<GroupRpcError | null>;
}

/**
 * 「你是第一个加入的人」（SIGLA-2298，PRD 用户故事 24）：自动群里只有我一个成员，且频道里除了系统消息还没有任何消息。
 * 由现状派生而不是记「这次加入让群落地」：刷新页面后照样成立，有人说话或第二个人加入后自然消失。
 */
export function isFirstAutoGroupMember(
  view: {
    readonly origin: GroupOrigin;
    readonly memberCount: number;
    readonly myRole: GroupRole | null;
  },
  messages: readonly ChatMessageView[],
): boolean {
  return (
    view.origin !== "user" &&
    view.memberCount === 1 &&
    view.myRole !== null &&
    messages.every((message) => message.author.kind === "system")
  );
}
