// 频道同步的传输端口（ADR-0237 决策 2）：`DirectConversationConnector` 只认这个面，不认识 WS。线上实现随社交实现票（SocialDirectConversation DO
// 的消息 API）落地；`/testing` 门的内存假 DO 现在就实现它，连接器的契约测试跑在假 DO 上。
import type {
  ChannelCursor,
  ChannelLoadOlderResult,
  ChannelWireFrame,
} from "../../domain/value-objects/channelSyncProtocol";

export interface ChannelSyncSink {
  readonly onFrame: (frame: ChannelWireFrame) => void;
  readonly onConnected: (connected: boolean) => void;
}

export interface ChannelSyncTransport {
  /** 带增量游标建流（握手）；返回关闭函数。 */
  readonly open: (
    channelId: string,
    since: ChannelCursor | null,
    sink: ChannelSyncSink,
  ) => () => void;
  /** `beforeSeq` 之前的一页；`beforeSeq` 已不在频道里 → null。 */
  readonly loadOlder: (
    channelId: string,
    beforeSeq: number,
    limit: number,
  ) => Promise<ChannelLoadOlderResult | null>;
  /** 阅读推进：写本成员的 `channel_members.last_read_seq`（只前进不后退）。 */
  readonly markRead: (channelId: string, seq: number) => Promise<void>;
}
