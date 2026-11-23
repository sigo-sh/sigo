// Bot 线程在统一会话列表里的投影（ADR-0237 决策 3 / 5）：来源 = `GET /bots` 的 `BotView`（服务端由 `bots.last_message_*` +
// `last_read_at` 算好 `unread`，口径 `isBotUnread`：只算 bot 产出）。壳的 `useConversationList()` 把它与社交的摘要流合并排序。
import type { ConversationSummary } from "@sigla/conversation-store";
import type { MarketDataDemand } from "@sigla/shared-kernel";

import type { BotView } from "../../domain/value-objects/chatProtocol";
import type { BotOwnerSession } from "../../infrastructure/client/botRuntime";
import { useBots } from "./useBots";

const EMPTY: readonly ConversationSummary[] = [];

/** 一个 bot 的会话摘要。Bot 只有「有 / 无」未读，有 = 1；没有置顶（`pinnedAt` 恒 null），静音映射为 `none`。 */
export function botConversationSummaryOf(bot: BotView): ConversationSummary {
  return {
    source: "bot",
    id: bot.botId,
    title: bot.name,
    avatar: { kind: "bot", key: `${bot.avatar.shape}:${bot.avatar.color}` },
    lastMessageAt: bot.lastMessageAt,
    // Bot 线程没有「值得注意的时刻」另一说：排序键跟最后一条消息（ADR-0281 §4）。
    activityAt: bot.lastMessageAt,
    preview: bot.lastMessagePreview,
    unreadCount: bot.unread ? 1 : 0,
    mentionCount: 0,
    pinnedAt: null,
    notify: bot.notificationsMuted ? "none" : "all",
    folder: "primary",
    state: "active",
    ...(bot.templateKey === null ? {} : { badge: bot.templateKey }),
  };
}

/** 所有者全部 bot 的会话摘要（未排序；排序归壳的 `useConversationList`）。未登录 / 加载中 = 空数组。 */
export function useBotConversationSummaries(
  session: BotOwnerSession | null | undefined,
  demand: MarketDataDemand,
): { readonly summaries: readonly ConversationSummary[]; readonly isLoading: boolean } {
  const bots = useBots(session, demand);
  return {
    summaries: bots.data === undefined ? EMPTY : bots.data.map(botConversationSummaryOf),
    isLoading: bots.isLoading,
  };
}
