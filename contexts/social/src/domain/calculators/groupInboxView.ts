// 群条目的读模型派生（ADR-0281 §4 / §5，SIGLA-2290）：未读数与排序键都在这里算，两壳只做格式化。
// 输入 = 本人收件箱里的群条目（成员关系 + 按频道已读游标）+ 拉来的群头（各频道 lastSeq）。不重算业务规则。
import type {
  GroupHeadView,
  GroupInboxEntryView,
  GroupNotifyLevel,
} from "../value-objects/groupInboxProtocol";

/**
 * 未读 = Σ（该频道 lastSeq − 我的 read_seq），只算我能看到的频道（群头已按角色过滤），下限 0。
 * 归档群不计新未读（ADR-0280 §5：只读、不计新未读）。
 */
export function groupUnreadCount(
  entry: GroupInboxEntryView,
  head: GroupHeadView | null | undefined,
): number {
  if (entry.state === "invited") return 0;
  // 群头已归档而收件箱投影还没跟上时也按归档算（两处只要一处说归档就不计）。
  if (entry.archivedAt !== null || head == null || head.archived) return 0;
  const reads = new Map(entry.reads.map((read) => [read.channelId, read.readSeq]));
  let total = 0;
  for (const channel of head.channels) {
    total += Math.max(0, channel.lastSeq - (reads.get(channel.channelId) ?? 0));
  }
  return total;
}

/** 一个频道的未读（SIGLA-2329，频道栏用）：未读条数与本频道游标之后的 @ 数。 */
export interface GroupChannelUnread {
  readonly channelId: string;
  readonly unreadCount: number;
  readonly mentionCount: number;
}

/**
 * 逐频道未读（SIGLA-2329）：`channels` 给我能看到的频道与各自最新序号（群页在线时用分片推来的值，
 * 不在线用群头）。未读 = lastSeq − 本频道 read_seq（下限 0）；@ 数 = 收件箱里落在本频道、游标之后的提及。
 * 没有收件箱条目（访客 / 刚加入投影未到）、邀请态、归档群 → 全 0。顺序跟随 `channels`。
 */
export function groupChannelUnreads(
  entry: GroupInboxEntryView | null | undefined,
  channels: readonly { readonly channelId: string; readonly lastSeq: number }[],
): readonly GroupChannelUnread[] {
  const counted = entry != null && entry.state !== "invited" && entry.archivedAt === null;
  const reads = new Map((entry?.reads ?? []).map((read) => [read.channelId, read.readSeq]));
  const mentions = new Map<string, number>();
  for (const mention of entry?.mentions ?? [])
    mentions.set(mention.channelId, (mentions.get(mention.channelId) ?? 0) + 1);
  return channels.map((channel) => ({
    channelId: channel.channelId,
    unreadCount: counted ? Math.max(0, channel.lastSeq - (reads.get(channel.channelId) ?? 0)) : 0,
    mentionCount: counted ? (mentions.get(channel.channelId) ?? 0) : 0,
  }));
}

/**
 * 排序键 activityAt（ADR-0281 §4）：`all` = 群里最新一条消息的时间；
 * `mentions` / `none` = max（我最后一次读、我最后一次被 @ / 回复、加入时间）。
 * 所以热门群只有在我参与、或有人找我时才浮上来。
 */
export function groupActivityAt(
  entry: GroupInboxEntryView,
  head: GroupHeadView | null | undefined,
): string | null {
  if (entry.state === "invited") return entry.invitedAt ?? entry.joinedAt;
  if (entry.notify === "all" && head != null) return groupLatestMessageAt(head) ?? entry.joinedAt;
  return laterOf(laterOf(entry.lastReadAt, entry.lastMentionAt ?? null), entry.joinedAt);
}

/** @ 数（ADR-0281 §3）= 游标之后的提及条数（收件箱已按游标筛好）；归档群不计新未读。 */
export function groupMentionCount(entry: GroupInboxEntryView): number {
  if (entry.state === "invited") return 0;
  if (entry.archivedAt !== null) return 0;
  return (entry.mentions ?? []).length;
}

/** 此刻生效的通知级别：限时静音到期前按 none（ADR-0281 §6）。 */
export function groupEffectiveNotify(
  entry: Pick<GroupInboxEntryView, "notify" | "mutedUntil">,
  nowMs: number,
): GroupNotifyLevel {
  const until = entry.mutedUntil ?? null;
  if (until !== null && until > new Date(nowMs).toISOString()) return "none";
  return entry.notify;
}

/**
 * 一条提及此刻还该不该推（收件箱落库时与 Queue 到点回查同一条规则，ADR-0281 §6 / PRD §F）：
 * 群没归档、生效级别不是 none（mentions / all 都推 @ 与回复）、这条还在本人游标之后（读过就不推）。
 * 屏蔽了发送者的提及根本不落库，`@全体` 不按人送，都不经过这里。
 */
export function groupMentionPushDue(
  entry: GroupInboxEntryView,
  mention: { readonly channelId: string; readonly seq: number },
  nowMs: number,
): boolean {
  if (entry.state === "invited" || entry.archivedAt !== null) return false;
  if (groupEffectiveNotify(entry, nowMs) === "none") return false;
  const read = entry.reads.find((item) => item.channelId === mention.channelId)?.readSeq ?? 0;
  return mention.seq > read;
}

/**
 * 私密群 `all` 摘要此刻还该不该推（ADR-0281 §6，SIGLA-2307）：只有 `all` 档推（mentions / none 不推）、
 * 群没归档、这条还在频道游标之后。
 */
export function groupDigestPushDue(
  entry: Pick<GroupInboxEntryView, "state" | "archivedAt" | "notify" | "mutedUntil" | "reads">,
  digest: { readonly channelId: string; readonly seq: number },
  nowMs: number,
): boolean {
  if (entry.state === "invited" || entry.archivedAt !== null) return false;
  if (groupEffectiveNotify(entry, nowMs) !== "all") return false;
  const read = entry.reads.find((item) => item.channelId === digest.channelId)?.readSeq ?? 0;
  return digest.seq > read;
}

/** 群头里最新一条消息的时刻（用于 `all` 排序与列表时间）。 */
export function groupLatestMessageAt(head: GroupHeadView): string | null {
  if (head.latest !== null) return head.latest.at;
  let latest: string | null = null;
  for (const channel of head.channels) latest = laterOf(latest, channel.lastMessageAt);
  return latest;
}

/** 我上次看的频道（打开群时落到它；没看过回 null → 群页用默认频道）。 */
export function lastReadChannelId(entry: GroupInboxEntryView): string | null {
  let best: { channelId: string; readSeq: number } | null = null;
  for (const read of entry.reads)
    if (read.readSeq > 0 && (best === null || read.readSeq > best.readSeq)) best = read;
  return best?.channelId ?? null;
}

function laterOf(a: string | null, b: string | null): string | null {
  if (a === null) return b;
  if (b === null) return a;
  return a >= b ? a : b;
}

/**
 * 服务端推送带的 App 角标里群的那一份（ADR-0281 §6 角标口径）：生效级别 mentions 计 @ 数、none 计 0。
 * `all` 的未读数要群头才算得出（服务端不按人存），这里先计 @ 数作下限；App 醒来按 Chats 角标同一函数对账。
 */
export function groupInboxBadgeCount(
  entries: readonly GroupInboxEntryView[],
  nowMs: number,
): number {
  let total = 0;
  for (const entry of entries) {
    if (entry.state === "invited") continue;
    if (groupEffectiveNotify(entry, nowMs) !== "none") total += groupMentionCount(entry);
  }
  return total;
}
