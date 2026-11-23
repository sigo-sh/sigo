// Bot 首页的纯派生：「Latest from your bots」的排序与未读计数。
import type { BotView } from "@sigla/bot";

/** 有过对话的 bot，按最后一条消息从新到旧；没发过消息的不进「最新」列表。 */
export function latestBots(bots: readonly BotView[], limit = 8): readonly BotView[] {
  return bots
    .filter((bot) => bot.lastMessageAt !== null)
    .toSorted((a, b) => Date.parse(b.lastMessageAt ?? "") - Date.parse(a.lastMessageAt ?? ""))
    .slice(0, limit);
}

export function unreadCount(bots: readonly BotView[]): number {
  return bots.filter((bot) => bot.unread).length;
}
