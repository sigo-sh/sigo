// 线程里的回复引用与表情回应（SIG-250，ADR-0365 §8）：线上常量、metadata 形状与坏形状解码。
// 回复引用只认服务端发送时拍下的快照（被引消息之后可能搬进冷归档 / 被压缩）；表情回应在单所有者 DO 里 `mine` 恒真。
// 零运行时依赖：本文件经 `.` 门进两壳，只放类型、字面量常量与纯函数。

/** 聊天帧 body 里带「回复哪一条」的字段名（与 `CHAT_SESSION_TOKEN_FIELD` / 附件同层）；服务端校验后落库。 */
export const CHAT_REPLY_TO_FIELD = "replyTo";

/** 落在用户消息 `metadata` 里的键：服务端投影的回复引用；客户端写进新消息的同名键一律先剥掉。 */
export const MESSAGE_REPLY_METADATA_KEY = "replyTo";
/** 落在消息 `metadata` 里的键：服务端投影的表情聚合。 */
export const MESSAGE_REACTIONS_METADATA_KEY = "reactions";

/** 回复摘录上限（字符，按码点裁）：既做展示，也做注入模型上下文的上限。 */
export const REPLY_EXCERPT_MAX_CHARS = 500;
/** 单个表情的长度上限（同私信）。 */
export const REACTION_MAX_LENGTH = 64;
/** 一条消息至多存几种表情（同群聊）。 */
export const REACTION_KIND_LIMIT = 20;

/** 常用表情（两壳的快捷反应条共用；bot 消息上的表情是给 bot 的反馈）。 */
export const BOT_QUICK_REACTIONS = ["👍", "❤️", "😂", "😮", "😢", "🙏"] as const;
export type BotQuickReaction = (typeof BOT_QUICK_REACTIONS)[number];

/** 被引用消息的作者：bot 产出 / 所有者自己。 */
export type ReplyAuthorKind = "bot" | "human";

/** `metadata.replyTo` 的形状（服务端投影）；客户端乐观消息可先用本地快照，服务端回声时替换为权威一份。 */
export interface ReplyRefMetadata {
  readonly id: string;
  readonly author: ReplyAuthorKind;
  /** 纯文字摘录（已折叠空白、≤ {@link REPLY_EXCERPT_MAX_CHARS}）；没有文字 = ""。 */
  readonly excerpt: string;
}

/** `metadata.reactions` 的一项（这一版只有所有者能回应，`count` 恒 1、`mine` 恒真）。 */
export interface MessageReactionMetadata {
  readonly emoji: string;
  readonly count: number;
  readonly mine: boolean;
}

/** 表情规范化：非空、≤ {@link REACTION_MAX_LENGTH}，其余原样（不限定具体 emoji）。 */
export function normalizeReactionEmoji(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed === "" || trimmed.length > REACTION_MAX_LENGTH) return null;
  return trimmed;
}

/** `metadata.replyTo` 解码；没有 / 坏形状 → null（界面不画引用条）。 */
export function replyRefOf(metadata: unknown): ReplyRefMetadata | null {
  if (typeof metadata !== "object" || metadata === null) return null;
  const value = (metadata as Record<string, unknown>)[MESSAGE_REPLY_METADATA_KEY];
  if (typeof value !== "object" || value === null) return null;
  const { id, author, excerpt } = value as Record<string, unknown>;
  if (typeof id !== "string" || id === "") return null;
  if (author !== "bot" && author !== "human") return null;
  if (typeof excerpt !== "string") return null;
  return { id, author, excerpt: excerpt.slice(0, REPLY_EXCERPT_MAX_CHARS) };
}

/** `metadata.reactions` 解码：坏一项整组当没有（不猜、不补）。 */
export function reactionsOf(metadata: unknown): readonly MessageReactionMetadata[] {
  if (typeof metadata !== "object" || metadata === null) return [];
  const value = (metadata as Record<string, unknown>)[MESSAGE_REACTIONS_METADATA_KEY];
  if (!Array.isArray(value) || value.length > REACTION_KIND_LIMIT) return [];
  const reactions: MessageReactionMetadata[] = [];
  for (const item of value) {
    if (typeof item !== "object" || item === null) return [];
    const { emoji, count, mine } = item as Record<string, unknown>;
    if (normalizeReactionEmoji(emoji) === null) return [];
    if (typeof count !== "number" || !Number.isInteger(count) || count < 1) return [];
    if (typeof mine !== "boolean") return [];
    reactions.push({ emoji: emoji as string, count, mine });
  }
  return reactions;
}
