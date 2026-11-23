// Bot 线程的统一会话模型（ADR-0365 §1 / §2，SIG-247）：界面只认 `ChatThreadModel`，消息由投影（`chatView`）给出。
// 纯函数（参数入、值出，不订阅 store）：壳拿 `useBotChat` 的结果调它即可，故不带 use 前缀（ADR-0323 §5）。
// 写操作：发送（含回复）、表情回应（SIG-250）、编辑 / 撤回自己的消息（SIG-256）；重发在 Bot 由连接器自动重排，不面向用户，
// 其余方法按接口给出无操作实现。
import {
  chatTextOf,
  plainTextOf,
  type ChatDraft,
  type ChatMessageView,
  type ChatOpResult,
  type ChatThreadModel,
} from "@sigla/chat-kernel";

import type { ChatAttachment } from "../../domain/value-objects/chatAttachment";
import { REPLY_EXCERPT_MAX_CHARS } from "../../domain/value-objects/threadAnnotations";
import type { BotChat } from "../../headless/hooks/useBotChat";
import type { BotReplyDraft } from "../../headless/thread/threadStore";
import {
  BOT_CHAT_UNREAD_RULE,
  botChatActionsOf,
  botChatMessagesOf,
  type BotChatViewContext,
} from "./chatView";

/** 投影里由模型自己推出的两项（流式 id / 拒收尾），壳不用传。 */
export type BotChatViewBase = Omit<BotChatViewContext, "streamingId" | "dropRejectedTail">;

/**
 * 回复目标的本地快照（先画乐观引用条，SIG-250）：作者按消息种类，摘录折叠空白并裁到上限。服务端随后拍权威快照。
 * 壳的输入栏「正在回复」条也从目标消息取作者名与摘录。
 */
export function botReplyDraftOf(target: ChatMessageView): BotReplyDraft {
  const text = chatTextOf(target);
  const collapsed = text === null ? "" : plainTextOf(text).replace(/\s+/g, " ").trim();
  const chars = Array.from(collapsed);
  return {
    id: target.id,
    author: target.author.kind === "bot" ? "bot" : "human",
    excerpt:
      chars.length <= REPLY_EXCERPT_MAX_CHARS
        ? collapsed
        : chars.slice(0, REPLY_EXCERPT_MAX_CHARS).join(""),
  };
}

/** `replyToId` → 本地快照；目标不在已加载的线程里 → undefined（按普通消息发）。 */
export function botReplyDraftFor(
  items: readonly ChatMessageView[],
  replyToId: string | null | undefined,
): BotReplyDraft | undefined {
  if (replyToId === null || replyToId === undefined) return undefined;
  const target = items.find((item) => item.id === replyToId);
  return target === undefined ? undefined : botReplyDraftOf(target);
}

/** 一个 bot 线程的统一视图（`ChatThreadModel`）。`chat` 来自 `useBotChat`，卡片解码由壳经 `view` 注入。 */
export function botThreadModelOf(
  chat: BotChat,
  view: BotChatViewBase,
): ChatThreadModel<string | null, ChatAttachment> {
  // 在途层只把正在流式的那条追加 / 覆盖在末尾：busy 且末条是 bot 产出 = 它正在流式。
  const last = chat.messages.at(-1);
  const streamingId = chat.busy && last?.role === "assistant" ? last.id : null;
  const items = botChatMessagesOf(chat.messages, {
    ...view,
    streamingId,
    ...(chat.rejectReason === null ? {} : { dropRejectedTail: true }),
  });
  const actionsOf = (message: ChatMessageView) =>
    botChatActionsOf(message, {
      canSaveAsSkill: view.canSaveAsSkill === true,
      nowMs: view.nowMs,
    });
  return {
    items,
    syncState: chat.syncState,
    isEmpty: chat.isEmpty,
    hasOlder: chat.hasOlder,
    loadingOlder: chat.loadingOlder,
    readBoundary: chat.readBoundary,
    unreadRule: BOT_CHAT_UNREAD_RULE,
    loadOlder: chat.loadOlder,
    actionsOf,
    send: (draft: ChatDraft<ChatAttachment>) => {
      if (draft.text.trim() === "" || chat.busy || !chat.ready) return false;
      chat.send(
        draft.text,
        draft.attachments ?? [],
        undefined,
        botReplyDraftFor(items, draft.replyToId),
      );
      return true;
    },
    react: (messageId, emoji): Promise<ChatOpResult> => chat.react(messageId, emoji),
    edit: (messageId, draft): Promise<ChatOpResult> => chat.edit(messageId, draft.text),
    remove: (messageId): Promise<ChatOpResult> => chat.remove(messageId),
    retry: () => undefined,
    discard: () => undefined,
  };
}
