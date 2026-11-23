// Chats 角标对账（SIGLA-2143 拍板第 1 / 4 条）：会话列表（Bot + 私信）就位后，按 `conversationBadgeCount` 算 Chats
// tab 角标，并把同一个数设成 App 图标角标；顺带撤掉通知中心里已读会话的私信通知。App 回前台时列表重新同步，
// 这里就会再跑一遍——静默推送丢了也能自愈。列表在加载 / 数据断开（失焦）时不动，留着上一次的值。
import { useEffect } from "react";

import type { BotOwnerSession } from "@sigla/bot";
import { conversationBadgeCount } from "@sigla/conversation-store";
import type { MarketDataDemand } from "@sigla/shared-kernel";

import { dismissReadDmNotifications, setAppBadge } from "../notifications/dmNotificationCenter";
import { publishChatsBadge } from "./chatsBadge";
import { useConversationList } from "./useConversationList";

export function useChatsBadgeSync(
  session: BotOwnerSession | null | undefined,
  demand: MarketDataDemand,
): void {
  const list = useConversationList(session, demand);
  const settled = session != null && demand.data && !list.isLoading;
  const badge = conversationBadgeCount(list.conversations);
  const unread = list.conversations
    .filter((conversation) => conversation.source === "dm" && conversation.unreadCount > 0)
    .map((conversation) => conversation.id)
    .join(",");
  const userId = session?.userId;
  // 外部系统同步：系统角标与通知中心。
  useEffect(() => {
    if (!settled || userId === undefined) return;
    publishChatsBadge(badge);
    void setAppBadge(badge);
    void dismissReadDmNotifications(userId, new Set(unread === "" ? [] : unread.split(",")));
  }, [settled, userId, badge, unread]);
}
