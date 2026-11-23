// 会话列表的投影契约（ADR-0237 决策 3–5；`folder` 分区见 ADR-0252 第 17 条；收件箱条目形状见 ADR-0281 §8）：
// 各 context 从自己的读模型算好再发布，壳把两条流合并排序（决策 4）。
// 本包不重算未读（决策 5：Bot 沿用 `isBotUnread`，社交 = `last_message_seq − last_read_seq`），只定形状、排序与角标口径。
import type { ConversationSource } from "../protocol/conversationKey";

/** 头像来源：`preset` = 预设头像 id（users 的 `AVATAR_CHOICES`）；`upload` = R2 object key；`bot` = `<shape>:<color>`。 */
export interface ConversationAvatar {
  readonly kind: "preset" | "upload" | "bot";
  readonly key: string;
}

/** 会话所在分区（ADR-0252 第 17 条）：列表顶部 All / Bot / People / Requests 按它分组；bot 恒 `primary`。 */
export type ConversationFolder = "primary" | "requests" | "spam";

/**
 * 通知级别（ADR-0281 §6）：一个轴替代「静音」，同一个字段同时决定推送、列表未读样式与角标。
 * 限时静音 = 到期前按 `none` 处理。Bot 线程 / 私信只有 `all` / `none`，群多一档 `mentions`。
 */
export type ConversationNotify = "all" | "mentions" | "none";

/**
 * 收件箱条目的状态（ADR-0281 §2 / §8）：群邀请 = `invited`、已归档还没删除的群 = `archived`；
 * Bot 线程与私信会话恒 `active`。
 */
export type ConversationEntryState = "active" | "invited" | "archived";

export interface ConversationSummary {
  readonly source: ConversationSource;
  /** 该来源内的 id（Bot 线程 / 私信 = botId / conversationId；群 = groupId，一个群一个条目，ADR-0281 §1）。 */
  readonly id: string;
  readonly title: string;
  readonly avatar: ConversationAvatar;
  /** ISO；最后一条消息的时刻，只用于显示。从未有消息 = null。 */
  readonly lastMessageAt: string | null;
  /** ISO；排序键——最后一次值得我注意的时刻（ADR-0281 §4）。从未有 = null（排到最后）。 */
  readonly activityAt: string | null;
  readonly preview: string | null;
  /** 各来源算好的数；Bot 只有「有 / 无」，有 = 1。 */
  readonly unreadCount: number;
  /** 未被读到的 @ / 回复条数（ADR-0281 §3）；Bot 线程与私信恒 0。 */
  readonly mentionCount: number;
  /** ISO；未置顶 = null。 */
  readonly pinnedAt: string | null;
  /** 通知级别（ADR-0281 §6）；Bot / 私信的静音映射为 `none`。 */
  readonly notify: ConversationNotify;
  /** 消息请求 / 垃圾箱分区（ADR-0252）；bot 恒 `primary`。 */
  readonly folder: ConversationFolder;
  /** 收件箱条目状态（ADR-0281 §2）；Bot / 私信恒 `active`。 */
  readonly state: ConversationEntryState;
  /** 来源专属的小标（Bot 的模板 / 群的频道名等）；没有就不带。 */
  readonly badge?: string;
}

/**
 * 会话列表顺序（ADR-0281 §4）：`pinnedAt DESC, activityAt DESC`——置顶的在前（新置顶在上），其余按最后一次值得我
 * 注意的时刻，而不是最新消息（热门群不会把私信一直压在下面）；没有 activity 的在最后。时刻都是 ISO 串，字典序即
 * 时间序。同刻按 `source` / `id` 稳定排，两壳结果一致。
 */
export function sortConversationSummaries(
  summaries: readonly ConversationSummary[],
): readonly ConversationSummary[] {
  return [...summaries].sort(
    (a, b) =>
      compareDesc(a.pinnedAt, b.pinnedAt) ||
      compareDesc(a.activityAt, b.activityAt) ||
      a.source.localeCompare(b.source) ||
      a.id.localeCompare(b.id),
  );
}

/** 一个来源发布的摘要流（bot / social 各一条）。 */
export interface ConversationSummarySource {
  readonly summaries: readonly ConversationSummary[];
  readonly isLoading: boolean;
}

export interface ConversationList {
  readonly conversations: readonly ConversationSummary[];
  readonly isLoading: boolean;
}

/** 多条摘要流合一（决策 4）：拼接后按 {@link sortConversationSummaries} 排；任一来源加载中即加载中。两壳只调这一份。 */
export function mergeConversationSources(
  sources: readonly ConversationSummarySource[],
): ConversationList {
  return {
    conversations: sortConversationSummaries(sources.flatMap((source) => source.summaries)),
    isLoading: sources.some((source) => source.isLoading),
  };
}

/**
 * 未读角标（SIGLA-2143 拍板第 1 条，口径按 ADR-0281 §6 改写）：Chats tab 角标与 App 图标角标同一个数，两处只调这一份。
 * 只计 `primary` 分区；每个条目按自己的通知级别计——`all` 计未读数、`mentions` 计 @ 数、`none` 计 0。
 * 消息请求 / 垃圾格不计。
 */
export function conversationBadgeCount(conversations: readonly ConversationSummary[]): number {
  let total = 0;
  for (const conversation of conversations) {
    if (conversation.folder !== "primary") continue;
    if (conversation.notify === "all") total += conversation.unreadCount;
    else if (conversation.notify === "mentions") total += conversation.mentionCount;
  }
  return total;
}

/**
 * 列表行该显示哪种未读提示（ADR-0281 §6「列表显示」）：数字 / 点 / @ 数三选一。两壳的行都照它选样式，
 * 具体视觉（数字 / 点 / @ 数）由各壳自己还原。
 */
export type ConversationUnreadHint =
  | { readonly kind: "none" }
  | { readonly kind: "count"; readonly count: number }
  | { readonly kind: "dot" }
  | { readonly kind: "mentions"; readonly count: number };

/** `all` → 未读数；`mentions` → 有 @ 时 @ 数、只有未读时一个点；`none` → 不显示未读，@ 数照常显示。 */
export function conversationUnreadHint(
  conversation: Pick<ConversationSummary, "notify" | "unreadCount" | "mentionCount">,
): ConversationUnreadHint {
  if (conversation.notify === "all")
    return conversation.unreadCount > 0
      ? { kind: "count", count: conversation.unreadCount }
      : { kind: "none" };
  if (conversation.mentionCount > 0) return { kind: "mentions", count: conversation.mentionCount };
  if (conversation.notify === "mentions" && conversation.unreadCount > 0) return { kind: "dot" };
  return { kind: "none" };
}

/** 列表角标里的数字上限（ADR-0281 §6 / SIGLA-2332 设计稿：超过显示 99+）。 */
export const UNREAD_BADGE_MAX = 99;

/**
 * 角标文字（SIGLA-2332）：`count` → 未读数、`mentions` → `@` + @ 数，超过 {@link UNREAD_BADGE_MAX} 写成 `99+`；
 * 点 / 不显示 → null（壳画点或什么都不画）。两壳的群行与私信行都照它出字。
 */
export function conversationUnreadLabel(hint: ConversationUnreadHint): string | null {
  const capped = (count: number) =>
    count > UNREAD_BADGE_MAX ? `${UNREAD_BADGE_MAX}+` : String(count);
  if (hint.kind === "count") return capped(hint.count);
  if (hint.kind === "mentions") return `@${capped(hint.count)}`;
  return null;
}

/** 非空的在前、同为非空按字典序倒排、同为 null 相等。 */
function compareDesc(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a < b ? 1 : -1;
}
