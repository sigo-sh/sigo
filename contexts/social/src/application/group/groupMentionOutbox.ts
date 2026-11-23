// 群 DO → 被提及者收件箱 DO 的提及 topic（ADR-0279 §1 / ADR-0281 §3，SIGLA-2293；ADR-0330 §2）：群消息不按成员扇出，
// 只有 @ 与回复按人写。每（收件人, 消息）一行（合并键），与发送同一 transactionSync 经 durable-work outbox 写入；alarm 投递。
// 收件箱侧按 (groupId, messageId) 幂等，重投不会多计一次。
import { defineTrustedOutboxTopic, enqueue } from "@sigla/durable-work";

import type { GroupMentionDelivery } from "../../domain/value-objects/groupInboxProtocol";
import type { ChannelStorage } from "../../infrastructure/sqlite/sqlStorage";

export interface GroupMentionPayload {
  readonly recipientId: string;
  readonly delivery: GroupMentionDelivery;
}

export const GROUP_MENTION_TOPIC = defineTrustedOutboxTopic<GroupMentionPayload>("group_mention", {
  coalesceKey: (payload) => `${payload.recipientId}:${payload.delivery.messageId}`,
});

/** 写一行（调用方负责包在发送的同一事务里）。同一（收件人, 消息）重复写保持一行。 */
export function enqueueGroupMention(
  storage: ChannelStorage,
  recipientId: string,
  delivery: GroupMentionDelivery,
  nowMs: number,
): void {
  enqueue(storage.sql, GROUP_MENTION_TOPIC, { recipientId, delivery }, { now: nowMs, trace: null });
}

/** 删某发送者尚未投出的提及（账号数据删除；已投出的收件箱条目另走收件箱侧清理）。 */
export function dropGroupMentionsFrom(storage: ChannelStorage, senderId: string): void {
  storage.sql.exec(
    "DELETE FROM outbox WHERE topic = ? AND json_extract(payload_json, '$.delivery.senderId') = ?",
    GROUP_MENTION_TOPIC.name,
    senderId,
  );
}
