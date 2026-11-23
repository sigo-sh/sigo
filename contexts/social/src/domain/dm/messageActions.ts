// 私信的消息操作（ADR-0252 §5 / §23，SIGLA-2139）：编辑与撤回的时限在服务端判定（发出后 15 分钟内），
// 超时返回错误码；表情是消息上的附加数据，emoji 只做长度校验（1–64，schema 同口径）。

/** 编辑 / 撤回时限：发出后 15 分钟（ADR-0252 §5）。 */
export const DM_MESSAGE_ACTION_WINDOW_MS = 15 * 60_000;

/** 表情长度上限（与 `message_reactions.emoji` 的 CHECK 一致）。 */
export const DM_REACTION_MAX_LENGTH = 64;

/** 常用表情（两壳的快捷反应条共用一份，服务端不限制具体 emoji）。 */
export const DM_QUICK_REACTIONS = ["👍", "❤️", "😂", "😮", "😢", "🙏"] as const;
export type DmQuickReaction = (typeof DM_QUICK_REACTIONS)[number];

/** 这条消息还在编辑 / 撤回时限内吗（`createdAt` 不是合法 ISO → false，按超时处理）。 */
export function dmMessageActionOpen(createdAt: string, nowMs: number): boolean {
  const createdMs = Date.parse(createdAt);
  if (!Number.isFinite(createdMs)) return false;
  return nowMs - createdMs <= DM_MESSAGE_ACTION_WINDOW_MS;
}

/** 规范化表情：去首尾空白、长度 1–64；不合法 → null（调用方给 INVALID_EMOJI）。 */
export function normalizeDmReactionEmoji(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > DM_REACTION_MAX_LENGTH) return null;
  return trimmed;
}
