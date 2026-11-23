// 社交在统一会话列表里的投影（ADR-0237 决策 3 / 5，ADR-0252 §14，ADR-0281 §1 / §4）：来源 = 收件箱 WS 的会话行
// （私信）与群条目（一个群一行），未读由私信会话 DO 算好、群由「群头 − 本人游标」合成。
// 壳的 `useConversationList()` 把它与 Bot 的摘要流合并排序。
import type { ConversationSummary } from "@sigla/conversation-store";
import type { MarketDataDemand } from "@sigla/shared-kernel";

import {
  groupActivityAt,
  groupEffectiveNotify,
  groupLatestMessageAt,
  groupMentionCount,
  groupUnreadCount,
} from "../../domain/calculators/groupInboxView";
import { isInboxEntryMuted } from "../../domain/dm/dmPushPolicy";
import type { InboxEntryView } from "../../domain/value-objects/dmProtocol";
import type {
  GroupHeadView,
  GroupInboxEntryView,
} from "../../domain/value-objects/groupInboxProtocol";
import { useDmInbox } from "../dm/useDmInbox";
import { useGroupHeads } from "../group/useGroupHeads";
import { useInboxMuteClock } from "./useInboxMuteClock";

/**
 * 收件箱行 → 会话摘要。收件箱只存对方 user_id：`title` 先放 user_id，展示名 / 头像由壳按 `id` 取公开资料覆盖
 *（公开资料归 users，ADR-0235 Conformist）。
 */
export function dmConversationSummaryOf(entry: InboxEntryView, nowMs: number): ConversationSummary {
  // 静音按到期时刻判（1h / 8h 到期后恢复计入角标），见 useInboxMuteClock。
  const muted = isInboxEntryMuted(entry, nowMs);
  return {
    source: "dm",
    id: entry.conversationId,
    title: entry.peerId ?? entry.conversationId,
    avatar: { kind: "preset", key: entry.peerId ?? "" },
    lastMessageAt: entry.lastMessageAt,
    // 私信只有「最后一条消息」一个活动时刻；排序键跟它（ADR-0281 §4）。
    activityAt: entry.lastMessageAt,
    preview: entry.lastMessageUnsent
      ? null
      : (entry.preview ?? (entry.lastMessageHasImage ? "📷" : null)),
    unreadCount: entry.unreadCount,
    // 私信没有 @ 与回复计数（ADR-0281 §3：提及只属于群）。
    mentionCount: 0,
    pinnedAt: entry.pinnedAt,
    // 私信只有 all / none 两档：静音 = none。
    notify: muted ? "none" : "all",
    folder: entry.folder,
    state: "active",
  };
}

/**
 * 群条目 → 会话摘要（ADR-0281 §1 / §4）：`id` 是 groupId（一个群一行，不是每频道一行）；
 * 未读 = Σ（频道 lastSeq − 我的 read_seq）；@ 数 = 游标之后的提及；排序键按通知级别选（热门群不会把私信压下去）。
 * 限时静音到期前 `notify` 按 none（角标与列表样式随之变），到期时刻由 `useInboxMuteClock` 推着重算。
 */
export function groupConversationSummaryOf(
  entry: GroupInboxEntryView,
  head: GroupHeadView | null | undefined,
  nowMs: number = Date.now(),
): ConversationSummary {
  const invited = entry.state === "invited";
  return {
    source: "group",
    id: entry.groupId,
    title: entry.name,
    avatar: { kind: "preset", key: entry.groupId },
    lastMessageAt: invited || head == null ? null : groupLatestMessageAt(head),
    activityAt: groupActivityAt(entry, head),
    preview: invited
      ? null
      : (head?.latest?.preview ?? (head?.latest?.hasImage === true ? "📷" : null)),
    unreadCount: groupUnreadCount(entry, head),
    mentionCount: groupMentionCount(entry),
    pinnedAt: entry.pinnedAt,
    notify: invited ? "none" : groupEffectiveNotify(entry, nowMs),
    // 群邀请进 Requests 分区（ADR-0281 §2）：不计未读、不推送，与消息请求同口径。
    folder: invited ? "requests" : "primary",
    state: invited ? "invited" : entry.archivedAt === null ? "active" : "archived",
  };
}

/** 全部社交会话摘要（未排序）：私信行 + 已加入的群。未登录 / 壳未接私信 → 空数组。 */
export function useSocialConversationSummaries(
  session: { readonly userId: string } | null | undefined,
  demand: MarketDataDemand,
  options: { readonly groupsVisible?: boolean } = {},
): {
  readonly summaries: readonly ConversationSummary[];
  readonly isLoading: boolean;
} {
  const inbox = useDmInbox(session, demand);
  // 群头：列表可见时立即拉、之后每 20 秒；不可见就停（ADR-0281 §5）。
  const heads = useGroupHeads(session, demand, options.groupsVisible ?? true);
  // 私信与群的限时静音都在到期那一刻重算（角标恢复）。
  const nowMs = useInboxMuteClock([...inbox.entries, ...inbox.groups]);
  return {
    summaries: [
      ...inbox.entries.map((entry) => dmConversationSummaryOf(entry, nowMs)),
      ...inbox.groups.map((entry) =>
        groupConversationSummaryOf(entry, heads.heads.get(entry.groupId), nowMs),
      ),
    ],
    isLoading: (inbox.available && !inbox.synced) || heads.isLoading,
  };
}
