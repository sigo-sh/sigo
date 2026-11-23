// Chats tab 角标的发布点（SIGLA-2143）：Chats 屏按 `conversationBadgeCount` 算出未读数后发布到这里，底栏读它画
// tab 角标、同一个数也设成 App 图标角标——两处同一个函数、同一个值，不分叉。只存一个数，不进持久层。
import { useSyncExternalStore } from "react";

let count = 0;
const listeners = new Set<() => void>();

export function publishChatsBadge(next: number): void {
  if (next === count) return;
  count = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const snapshot = () => count;

export function useChatsBadge(): number {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
