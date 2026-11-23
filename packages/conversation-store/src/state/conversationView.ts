// 会话视图的判定（ADR-0237 决策 1，承 ADR-0229 §1 / §5）：空会话、落点、未读分界。两壳、两个来源只调这里，不各写一套。
// 「哪条算对方产出 / 哪条晚于分界」由来源给规则（{@link ConversationUnreadRule}），本包不认识消息形状。
import type { ConversationSyncState, ReadingAnchor } from "./conversationState";

/** [[空会话]]：已同步、0 条、没有更早的。只有这时才渲染起手提示（同步中 0 条 ≠ 空）。 */
export function isEmptyConversation(input: {
  readonly syncState: ConversationSyncState;
  readonly messageCount: number;
  readonly hasOlder: boolean;
}): boolean {
  return input.syncState === "synced" && input.messageCount === 0 && !input.hasOlder;
}

export type ConversationLanding =
  | { readonly kind: "focus"; readonly messageId: string }
  | { readonly kind: "anchor"; readonly messageId: string; readonly offset: number }
  | { readonly kind: "bottom" };

/**
 * 首次落点（ADR-0229 §5）：推送点开定位 > [[阅读锚点]] > 贴底。目标消息不在已载入的消息里就降一级。
 * 有未读时落点不变（分界线只是画出来）。
 */
export function landingOf(input: {
  readonly focusMessageId: string | null;
  readonly anchor: ReadingAnchor | null;
  readonly messageIds: readonly string[];
}): ConversationLanding {
  const { focusMessageId, anchor, messageIds } = input;
  if (focusMessageId !== null && messageIds.includes(focusMessageId))
    return { kind: "focus", messageId: focusMessageId };
  if (anchor !== null && messageIds.includes(anchor.messageId))
    return { kind: "anchor", messageId: anchor.messageId, offset: anchor.offset };
  return { kind: "bottom" };
}

/**
 * 未读的来源规则：
 * - `isInbound`：这条是对方产出（Bot 的 assistant、社交里别人发的）——只有对方产出才计未读；
 * - `isUnread`：对方产出且晚于[[未读分界]]（Bot 比 `createdAt` 与 `last_read_at`，社交比 `seq` 与 `last_read_seq`）。
 */
export interface ConversationUnreadRule<M, B> {
  readonly isInbound: (message: M) => boolean;
  readonly isUnread: (message: M, readBoundary: B | null) => boolean;
}

/** [[未读分界]]线画在哪条消息之前：分界之后的第一条对方产出。没有未读 → null。 */
export function unreadDividerOf<M extends { readonly id: string }, B>(
  messages: readonly M[],
  readBoundary: B | null,
  rule: ConversationUnreadRule<M, B>,
): string | null {
  return messages.find((message) => rule.isUnread(message, readBoundary))?.id ?? null;
}

/**
 * 「↑ N 条未读」：分界之后、视口首条之前的对方产出条数。`firstVisibleId` = null 表示视口已在所有消息之下（全算）。
 * 分界之后的对方产出都算未读（分界本身就是按时刻 / 序号定的第一条）。
 */
export function unreadAboveCount<M extends { readonly id: string }, B>(
  messages: readonly M[],
  dividerId: string | null,
  firstVisibleId: string | null,
  rule: ConversationUnreadRule<M, B>,
): number {
  if (dividerId === null) return 0;
  const from = messages.findIndex((message) => message.id === dividerId);
  if (from < 0) return 0;
  const visible =
    firstVisibleId === null
      ? messages.length
      : messages.findIndex((message) => message.id === firstVisibleId);
  const to = visible < 0 ? messages.length : visible;
  return messages.slice(from, to).filter((message) => rule.isInbound(message)).length;
}
