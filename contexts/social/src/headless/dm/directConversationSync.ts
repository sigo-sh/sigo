// 私信会话的同步驱动（React-free，hook 与契约测试共用）：会话 WS 帧进 conversation store，连上 / 重连时按序续发待发送队列。
import { conversationHydrated, startConversationSync } from "@sigla/conversation-store";

import { resumeDirectOutgoing, type DmStore } from "../../application/dm/dmOutgoing";
import type { DmConversationTransport } from "../../application/ports/dmTransport";
import { createDirectConversationConnector } from "./DirectConversationConnector";

export function startDirectConversation(
  store: DmStore,
  transport: DmConversationTransport,
  conversationId: string,
): () => void {
  const stop = startConversationSync(
    store,
    createDirectConversationConnector(transport, conversationId),
  );
  const resume = () => resumeDirectOutgoing(store, transport, conversationId);
  const unsubscribe = store.subscribe((next, previous) => {
    if (next.connected && !previous.connected) resume();
  });
  // 冷启动：副本读完之前连上也算「连上」——读完再续发，否则待发送队列要等下一次重连（杀进程后续发会卡住）。
  let disposed = false;
  void conversationHydrated(store).then(() => {
    if (!disposed && store.getState().connected) resume();
  });
  if (store.getState().connected) resume();
  return () => {
    disposed = true;
    unsubscribe();
    stop();
  };
}
