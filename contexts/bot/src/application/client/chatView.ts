// Bot 线程 → 统一消息视图（ADR-0365 §2，SIG-247）：把 AI SDK 的 `UIMessage` 投影成 `@sigla/chat-kernel` 的
// `ChatMessageView`，界面从此看不到 wire 类型。正文按 part 顺序切块（文字 / 卡片交替保持原序，流式中的正文临时补全
// 未闭合 `**`）；卡片载荷由组合根按能力 context 解码后经 `partCardsOf` / `leadingCardsOf` / `trailingCardsOf` 注入
//（核心不依赖能力 context，ADR-0327 §1 规则二）。
// 「能做哪些操作」在这里按 Bot 的领域事实算（复制 / 回复 / 表情回应 / 编辑 / 撤回 / 存为技能；SIG-250 起回复与表情回应，
// SIG-256 起编辑与撤回也在这里）。
import type { UIMessage } from "ai";

import {
  parseChatMarkdown,
  richTextFromPlain,
  type ChatAction,
  type ChatAuthor,
  type ChatContent,
  type ChatMessageView,
  type ChatUnreadRule,
  type RichBlock,
  type RichInline,
} from "@sigla/chat-kernel";

import {
  messageText,
  routineInputText,
  withoutRejectedTail,
} from "../../domain/calculators/threadModel";
import { linkSegments } from "../../domain/calculators/webSourceModel";
import { isTelegramUntrustedBlock } from "../../domain/channel/telegramInbound";
import { reactionsOf, replyRefOf } from "../../domain/value-objects/threadAnnotations";
import {
  editedAtOf,
  messageEditOpen,
  removedReasonOf,
} from "../../domain/value-objects/threadOverrides";
import { messageCreatedAtOf } from "../../domain/value-objects/threadSyncProtocol";
import { isDesktopCommandInput, routineInputOf } from "../../infrastructure/client/threadWire";

/** 消息种类（原 web `messageKindOf`，SIG-247 收进投影）。 */
export type BotChatMessageKind = "user" | "routine" | "desktop_command" | "bot";

/** 一条消息里由组合根解码出的卡片块。`kind` 带来源前缀（`bot/proposal` …），壳按 kind 注册渲染器。 */
export interface BotChatCard {
  readonly kind: string;
  readonly payload: unknown;
}

/** 组合根给投影的上下文：谁在看、哪条在流式、卡片解码（核心不 import 能力 context）。 */
export interface BotChatViewContext {
  readonly selfId: string;
  /** `actionsOf` 判编辑时限用的低频时钟（壳传，不在渲染里读 `Date.now()`）。 */
  readonly nowMs: number;
  /** 正在流式生成的那条 assistant 消息 id；没在流式 = null。 */
  readonly streamingId?: string | null;
  /** 服务端刚拒收：去掉乐观插入的尾部（`withoutRejectedTail`）。 */
  readonly dropRejectedTail?: boolean;
  /** 所有者开了「允许 bot 写 skill」：回复菜单多一项「存为技能」。 */
  readonly canSaveAsSkill?: boolean;
  /** 与 `message.parts` 同序：每个 part 出的卡片（工具结果 / 确认卡 / 云电脑卡…）。 */
  readonly partCardsOf?: (message: UIMessage) => readonly (readonly BotChatCard[])[];
  /** 正文之前的卡片（图片记忆行 / 交易员 chip / Routine 徽章…）。 */
  readonly leadingCardsOf?: (message: UIMessage) => readonly BotChatCard[];
  /** 正文之后的卡片（来源 / 回执 / 运行详情 / 入口标注…）。 */
  readonly trailingCardsOf?: (message: UIMessage) => readonly BotChatCard[];
  /** 正文里允许成可点链接的 URL（bot 回复按本条回答的网页来源白名单）。 */
  readonly allowedLinksOf?: (message: UIMessage) => ReadonlySet<string> | null;
}

/** 消息种类：user = 所有者自己发的；routine = 例行发起的输入；desktop_command = 后台命令唤起的输入；其余是 bot 产出。 */
export function botChatMessageKindOf(message: UIMessage): BotChatMessageKind {
  if (message.role !== "user") return "bot";
  if (isDesktopCommandInput(message.metadata)) return "desktop_command";
  return routineInputOf(message.metadata) === null ? "user" : "routine";
}

/** 白名单内的 URL 成 link entity，其余原样文字（bot 正文的外链白名单，SIGLA-1659）。 */
function inlinesWithLinks(
  inlines: readonly RichInline[],
  allowed: ReadonlySet<string> | null,
): RichInline[] {
  if (allowed === null) return [...inlines];
  return inlines.flatMap((inline): RichInline[] => {
    if (inline.kind !== "text") return [inline];
    const segments = linkSegments(inline.text, allowed);
    if (!segments.some((segment) => segment.kind === "link")) return [inline];
    return segments.map((segment): RichInline => {
      if (segment.kind === "text") return { kind: "text", text: segment.text };
      return {
        kind: "entity",
        text: segment.text,
        entity: {
          kind: "link",
          start: segment.start,
          end: segment.start + segment.text.length,
          href: segment.url,
        },
      };
    });
  });
}

function blocksWithLinks(
  blocks: readonly RichBlock[],
  allowed: ReadonlySet<string> | null,
): RichBlock[] {
  return blocks.map((block) => {
    switch (block.kind) {
      case "paragraph":
      case "heading":
        return { ...block, inlines: inlinesWithLinks(block.inlines, allowed) };
      case "list":
        return {
          ...block,
          items: block.items.map((item) => ({
            ...item,
            inlines: inlinesWithLinks(item.inlines, allowed),
          })),
        };
      case "table":
        return {
          ...block,
          header: block.header.map((cell) => inlinesWithLinks(cell, allowed)),
          rows: block.rows.map((row) => row.map((cell) => inlinesWithLinks(cell, allowed))),
        };
    }
  });
}

function routineTextOf(message: UIMessage): string {
  const routine = routineInputOf(message.metadata);
  return routineInputText(message, routine?.hits != null || routine?.delivery != null);
}

function authorOf(message: UIMessage, kind: BotChatMessageKind, selfId: string): ChatAuthor {
  if (kind === "bot") return { kind: "bot", id: "bot" };
  if (kind === "user") return { kind: "human", id: selfId };
  return { kind: "system", id: kind };
}

/** 一条 Bot 线程消息 → 统一视图。 */
export function botChatMessageOf(message: UIMessage, context: BotChatViewContext): ChatMessageView {
  const kind = botChatMessageKindOf(message);
  const content: ChatContent[] = [];
  for (const card of context.leadingCardsOf?.(message) ?? [])
    content.push({ type: "card", kind: card.kind, payload: card.payload });

  if (kind === "user" || kind === "routine") {
    const text = kind === "routine" ? routineTextOf(message) : messageText(message);
    if (text !== "") content.push({ type: "text", text: richTextFromPlain(text) });
  } else if (kind === "bot") {
    const partCards = context.partCardsOf?.(message) ?? [];
    const allowed = context.allowedLinksOf?.(message) ?? null;
    const streaming = message.id === context.streamingId;
    message.parts.forEach((part, index) => {
      // 正文按 part 原序切块：一条回答里文字与工具卡片交替出现时顺序不丢（ADR-0365 §1）。
      if (part.type === "text") {
        if (part.text === "" || isTelegramUntrustedBlock(part.text)) return;
        content.push({
          type: "text",
          text: blocksWithLinks(parseChatMarkdown(part.text, { streaming }), allowed),
        });
        return;
      }
      for (const card of partCards[index] ?? [])
        content.push({ type: "card", kind: card.kind, payload: card.payload });
    });
  }

  for (const card of context.trailingCardsOf?.(message) ?? [])
    content.push({ type: "card", kind: card.kind, payload: card.payload });

  const reply = replyRefOf(message.metadata);
  const removed = removedReasonOf(message.metadata);
  return {
    id: message.id,
    seq: null,
    author: authorOf(message, kind, context.selfId),
    // 已撤回：界面只画墓碑，内容与表情不再下发（服务端投影已清空 parts，这里再兜一道客户端伪造）。
    content: removed === null ? content : [],
    replyTo:
      reply === null
        ? null
        : {
            id: reply.id,
            authorId: reply.author === "bot" ? "bot" : context.selfId,
            excerpt: reply.excerpt,
            removed: false,
          },
    reactions: removed === null ? reactionsOf(message.metadata) : [],
    status: message.id === context.streamingId ? "streaming" : "sent",
    statusReason: null,
    edited: editedAtOf(message.metadata) !== null,
    removed,
    underReview: null,
    createdAt: messageCreatedAtOf(message.metadata) ?? "",
  };
}

/** 整条线程 → 统一视图。被拒收时先去掉服务端没落库的乐观尾巴。 */
export function botChatMessagesOf(
  messages: readonly UIMessage[],
  context: BotChatViewContext,
): ChatMessageView[] {
  const source = context.dropRejectedTail === true ? withoutRejectedTail(messages) : messages;
  return source.map((message) => botChatMessageOf(message, context));
}

/**
 * 一条 Bot 消息此刻能做的操作（SIG-250 / SIG-256）：任何已落地的消息都能回复（引用它作为上下文）；bot 产出的消息能加表情
 * （作为反馈）、有正文可复制、开了 skill 写入可存为技能；所有者自己的消息可编辑（15 分钟内、有正文）与随时撤回。
 * 流式中不出菜单；墓碑（已撤回）不再给任何操作。Bot 线程只有所有者一个人，`human` 消息即本人。
 */
export function botChatActionsOf(
  message: ChatMessageView,
  options: { readonly canSaveAsSkill: boolean; readonly nowMs: number },
): ChatAction[] {
  if (message.status === "streaming" || message.removed !== null) return [];
  const hasText = message.content.some((block) => block.type === "text" && block.text.length > 0);
  const actions: ChatAction[] = [];
  if (message.author.kind === "bot") {
    if (hasText) actions.push("copy");
    actions.push("reply", "react");
    if (hasText && options.canSaveAsSkill) actions.push("save-skill");
    return actions;
  }
  actions.push("reply");
  if (
    hasText &&
    messageEditOpen(message.createdAt === "" ? null : message.createdAt, options.nowMs)
  )
    actions.push("edit");
  actions.push("remove");
  return actions;
}

/** 未读规则：bot 产出且进线程时刻晚于分界（从未打开过 = 全部 bot 产出）；没有时刻（迁移前）按已读。 */
export const BOT_CHAT_UNREAD_RULE: ChatUnreadRule<string | null> = {
  isInbound: (message) => message.author.kind === "bot",
  isUnread: (message, readBoundary) => {
    if (message.author.kind !== "bot") return false;
    if (readBoundary === null) return true;
    return message.createdAt !== "" && message.createdAt > readBoundary;
  },
};
