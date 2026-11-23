// 统一会话列表（ADR-0237 决策 4，SIGLA-1929）：Bot 线程与社交频道各发布自己的 `ConversationSummary` 流，壳在这里合并
// 排序（置顶优先，再按最近消息）。合并与排序只在 `@sigla/conversation-store` 写一份；本文件只做装配。
import { useBotConversationSummaries, type BotOwnerSession } from "@sigla/bot";
import { mergeConversationSources, type ConversationList } from "@sigla/conversation-store";
import type { MarketDataDemand } from "@sigla/shared-kernel";
import { useSocialConversationSummaries } from "@sigla/social";

/** 所有者的全部会话（Bot + 社交），已排序。未登录 = 两条流都为空。 */
export function useConversationList(
  session: BotOwnerSession | null | undefined,
  demand: MarketDataDemand,
): ConversationList {
  const bot = useBotConversationSummaries(session, demand);
  const social = useSocialConversationSummaries(session, demand);
  return mergeConversationSources([bot, social]);
}
