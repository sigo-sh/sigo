// 频道增量同步（ADR-0235 §协议契约，对齐 ADR-0229；ADR-0237 决策 2）。线上形状在 `@sigla/social/contract`（ADR-0319），
// 这里从契约派生 domain 用的类型名，外加握手游标、分页常量与未读计数。

import {
  CHANNEL_DELTA_FRAME,
  CHANNEL_SYNC_FRAME,
  type channelAttachmentViewSchema,
  type channelDeltaFrameSchema,
  type channelLoadOlderResultSchema,
  type channelMessageViewSchema,
  type channelReactionViewSchema,
  type channelSyncFrameSchema,
  type Wire,
} from "../../contract";
import { MESSAGE_PAGE_SIZE } from "../socialRules";

export { CHANNEL_DELTA_FRAME, CHANNEL_SYNC_FRAME };

/** reset 推最近多少条、`loadOlder` 一页上限、delta 最多多少条（超了退回 reset）。 */
export const CHANNEL_PAGE_SIZE = MESSAGE_PAGE_SIZE;

/** WS RPC 方法名：`loadOlder(beforeSeq, limit)`——社交按插入序翻页（ADR-0235），不按消息 id。 */
export const CHANNEL_LOAD_OLDER_METHOD = "loadOlder";

/** 增量游标：客户端本地副本的末条 `message_id` + 它收到的频道 `version`。 */
export interface ChannelCursor {
  readonly lastMessageId: string;
  readonly version: number;
}

/** 一条消息上的表情（SIGLA-2139）：同一 emoji 聚合出所有加过它的人。 */
export type ChannelReactionView = Wire<typeof channelReactionViewSchema>;

/** 一条消息上的附件（SIGLA-2144），不含对象 key。 */
export type ChannelAttachmentView = Wire<typeof channelAttachmentViewSchema>;

/**
 * 客户端看到的一条频道消息（DO `messages` 行的投影）。`id` = `message_id`（ULID 幂等键）；`seq` 只做排序、翻页与未读计数；
 * `version` = 这条最后一次变更时的 head 版本。软删的行 `body` / `cardPayloadJson` 为 null，表情也被清空。
 */
export type ChannelMessageView = Wire<typeof channelMessageViewSchema>;

/** 私信消息的运营处置状态（`visible` 不下发）。 */
export type DmMessageModeration = NonNullable<ChannelMessageView["moderation"]>;

/**
 * 连上那一帧：`since` 连续 → `delta`（version 大于 `since.version` 的消息）；否则 `reset`（最近 50 条 + `hasOlder`）。
 * `readBoundary` = 本成员的 `channel_members.last_read_seq`（0 = 从未读）。
 */
export type ChannelSyncFrame = Wire<typeof channelSyncFrameSchema>;

export type ChannelDeltaFrame = Wire<typeof channelDeltaFrameSchema>;

export type ChannelWireFrame = ChannelSyncFrame | ChannelDeltaFrame;

/** `loadOlder` 的结果：`beforeSeq` 之前（不含）的至多 `limit` 条，按 seq 正序。 */
export type ChannelLoadOlderResult = Wire<typeof channelLoadOlderResultSchema>;

/** 未读数（ADR-0235 / ADR-0237 决策 5）：`channels.last_message_seq − channel_members.last_read_seq`，不低于 0。 */
export function channelUnreadCountOf(lastMessageSeq: number, lastReadSeq: number): number {
  return Math.max(0, lastMessageSeq - lastReadSeq);
}
