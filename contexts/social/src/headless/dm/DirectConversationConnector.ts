// 频道的连接器（ADR-0237 决策 2，承 ADR-0235 §协议契约）：把 `ChannelSyncTransport` 的帧与 RPC 适配成 `@sigla/conversation-store`
// 的连接器契约。四个端口：握手（`open(channelId, since)`）、delta 帧回流、`loadOlder`（按 seq）、`markRead`（写 `last_read_seq`）。
import {
  ConversationCursorLostError,
  type ConversationConnector,
  type ConversationFrame,
  type ConversationKey,
  type ConversationUnreadRule,
} from "@sigla/conversation-store";

import type { ChannelSyncTransport } from "../../application/ports/channelSyncTransport";
import type { ChannelKind } from "../../domain/social.types";
import {
  CHANNEL_SYNC_FRAME,
  type ChannelMessageView,
  type ChannelWireFrame,
} from "../../domain/value-objects/channelSyncProtocol";

/** 频道会话：消息是 `ChannelMessageView`，[[未读分界]]是 `last_read_seq`。 */
export type DirectConversationConnector = ConversationConnector<ChannelMessageView, number>;

/** 频道在会话注册表里的键：`dm` / `group` × channelId。 */
export function channelConversationKey(kind: ChannelKind, channelId: string): ConversationKey {
  return { source: kind, id: channelId };
}

/** wire 帧 → 契约帧。 */
export function toConversationFrame(
  frame: ChannelWireFrame,
): ConversationFrame<ChannelMessageView, number> {
  return frame.type === CHANNEL_SYNC_FRAME
    ? { ...frame, kind: "sync" }
    : { ...frame, kind: "delta" };
}

/**
 * 频道的未读规则（ADR-0235）：别人发的、且 `seq` 大于本成员的 `last_read_seq`（0 / null = 从未读）。自己发的不算未读。
 */
export function channelUnreadRuleFor(
  selfUserId: string,
): ConversationUnreadRule<ChannelMessageView, number> {
  return {
    isInbound: (message) => message.senderId !== selfUserId,
    isUnread: (message, readBoundary) =>
      message.senderId !== selfUserId && message.seq > (readBoundary ?? 0),
  };
}

export function createDirectConversationConnector(
  transport: ChannelSyncTransport,
  channelId: string,
): DirectConversationConnector {
  return {
    handshake: (since, sink) =>
      transport.open(channelId, since, {
        onFrame: (frame) => sink.onFrame(toConversationFrame(frame)),
        onConnected: sink.onConnected,
      }),
    // 社交按插入序翻页：最早一条的 seq 之前的一页；seq 已不在频道里（频道被重放）→ 游标丢失，换一代连接拿 reset
    loadOlder: async (oldest, limit) => {
      const result = await transport.loadOlder(channelId, oldest.seq, limit);
      if (result === null) throw new ConversationCursorLostError();
      return result;
    },
    // 阅读推进按插入序写 `last_read_seq`（ADR-0235）
    markRead: (message) => transport.markRead(channelId, message.seq),
  };
}
