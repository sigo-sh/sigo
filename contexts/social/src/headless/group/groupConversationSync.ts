// 群频道的同步驱动（SIG-244，React-free，hook 与契约测试共用）：分片帧进 conversation store，连上 / 重连时按序续发待发送
// 队列。与私信的 `startDirectConversation` 同一套 store 契约，差别只在频道：`loadOlder` / `markRead` 由群连接器按
// channelId 绑定，待发送队列也按频道各一份（`ConversationKey{ source: 'group', id: channelId }`）。
import { conversationHydrated, startConversationSync } from "@sigla/conversation-store";

import {
  continueGroupOutgoing,
  resumeGroupOutgoing,
  type GroupSendTransport,
  type GroupStore,
} from "../../application/group/send/groupOutgoing";
import type { GroupChannelConnector } from "./GroupChannelConnector";

/** 同步驱动要的连接器面：发一条（outbox 驱动）+ 按频道建会话连接器（store 契约）。 */
export type GroupConversationTransport = GroupSendTransport &
  Pick<GroupChannelConnector, "conversationConnector">;

export function startGroupConversation(
  store: GroupStore,
  transport: GroupConversationTransport,
  channelId: string,
): () => void {
  // 补拉要按本地副本的末条序号算缺口：每次握手现读 store（副本读完才会握手）。
  const localSeq = () => store.getState().conversation.messages.at(-1)?.seq ?? 0;
  const stop = startConversationSync(store, transport.conversationConnector(channelId, localSeq));
  const resume = () => {
    void resumeGroupOutgoing(store, transport, channelId);
  };
  const unsubscribe = store.subscribe((next, previous) => {
    if (!next.connected) return;
    if (!previous.connected) {
      resume();
      return;
    }
    // 队首被确认 / 队列变化：接着发下一条（store 一次只等在飞的一条，顺序不乱）。
    if (next.conversation.outbox !== previous.conversation.outbox) {
      continueGroupOutgoing(store, transport, channelId);
    }
  });
  // 冷启动：副本读完之前连上也算「连上」——读完再续发，否则待发送队列要等下一次重连。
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
