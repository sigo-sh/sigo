// 私密群 `all` 通知的摘要队列（ADR-0281 §6，SIGLA-2307）——跑在群 DO 的存储上。
// 通知级别的权威在本人收件箱 DO；群 DO 只持有「本群选了 all 的成员」这份镜像。每条新消息给镜像里的人累加计数，
// 每人每群从第一条未发消息起 60 秒合并成一条「N 条新消息 + 最后一条预览」；窗口到期时 alarm 把它搬进 durable-work outbox
// （同一事务删窗口行），由 outbox 负责投给收件箱 DO（退避 / 死信，ADR-0330 §2）。本表是聚合窗口、不是外发队列。
import { defineTrustedOutboxTopic, enqueue } from "@sigla/durable-work";

import { isDmImageOnlyBody } from "../../../domain/dm/dmMedia";
import { GROUP_DIGEST_WINDOW_MS } from "../../../domain/group/groupInvites";
import type { GroupDigestDelivery } from "../../../domain/value-objects/groupInboxProtocol";
import type { GroupMessageView } from "../../../domain/value-objects/groupProtocol";
import type { ChannelStorage, SqlRow } from "../../../infrastructure/sqlite/sqlStorage";
import { readGroupProfileRow } from "../groupAuthority";

interface DigestRow extends SqlRow {
  readonly user_id: string;
  readonly window_started_at: number;
  readonly message_count: number;
  readonly last_message_id: string;
  readonly last_channel_id: string;
  readonly last_seq: number;
  readonly last_at: string;
  readonly preview: string | null;
  readonly attempts: number;
  readonly next_attempt_at: number;
}

export interface GroupDigestPayload {
  readonly userId: string;
  readonly delivery: GroupDigestDelivery;
}

export const GROUP_DIGEST_TOPIC = defineTrustedOutboxTopic<GroupDigestPayload>("group_digest");

export interface GroupDigestQueueItem {
  readonly userId: string;
  readonly delivery: GroupDigestDelivery;
  readonly attempts: number;
}

function previewOf(message: GroupMessageView): string | null {
  if (message.body === null || isDmImageOnlyBody(message.body)) return null;
  return [...message.body].slice(0, 120).join("");
}

/**
 * 收件箱 DO 写回通知级别镜像（ADR-0281 §6）：只有私密群的成员能订 `all`；退订 / 退出群时删行。
 * 公开群恒不可订（公开群没有 all 档）。
 */
export function setGroupAllSubscription(
  storage: ChannelStorage,
  input: { readonly userId: string; readonly subscribed: boolean; readonly now: string },
): { readonly subscribed: boolean } {
  return storage.transactionSync(() => {
    const profile = readGroupProfileRow(storage);
    if (profile === null || profile.visibility !== "private") return { subscribed: false };
    const member = storage.sql
      .exec<{ user_id: string }>(
        "SELECT user_id FROM group_members WHERE user_id = ?",
        input.userId,
      )
      .toArray();
    if (member.length === 0) return { subscribed: false };
    if (input.subscribed)
      storage.sql.exec(
        `INSERT INTO group_all_subscribers (user_id, subscribed_at) VALUES (?, ?)
         ON CONFLICT (user_id) DO UPDATE SET subscribed_at = excluded.subscribed_at`,
        input.userId,
        input.now,
      );
    else storage.sql.exec("DELETE FROM group_all_subscribers WHERE user_id = ?", input.userId);
    return { subscribed: input.subscribed };
  });
}

export function groupAllSubscribers(storage: ChannelStorage): readonly string[] {
  return storage.sql
    .exec<{ user_id: string }>("SELECT user_id FROM group_all_subscribers ORDER BY user_id")
    .toArray()
    .map((row) => row.user_id);
}

/**
 * 一条新消息进摘要队列（调用方在发送成功后调用）：私密群、未归档、镜像里有除作者以外的人才写。
 * 返回是否排了行（调用方据此挂 alarm）。
 */
export function recordGroupDigestMessage(
  storage: ChannelStorage,
  message: GroupMessageView,
  nowMs: number,
): boolean {
  return storage.transactionSync(() => {
    const profile = readGroupProfileRow(storage);
    if (profile === null || profile.visibility !== "private" || profile.archived_at !== null)
      return false;
    const subscribers = groupAllSubscribers(storage).filter(
      (userId) => userId !== message.senderId,
    );
    if (subscribers.length === 0) return false;
    const preview = previewOf(message);
    for (const userId of subscribers)
      storage.sql.exec(
        `INSERT INTO group_digest_queue
           (user_id, window_started_at, message_count, last_message_id, last_channel_id, last_seq,
            last_at, preview, attempts, next_attempt_at)
         VALUES (?, ?, 1, ?, ?, ?, ?, ?, 0, ?)
         ON CONFLICT (user_id) DO UPDATE SET message_count = group_digest_queue.message_count + 1,
           last_message_id = excluded.last_message_id,
           last_channel_id = excluded.last_channel_id,
           last_seq = excluded.last_seq,
           last_at = excluded.last_at,
           preview = excluded.preview`,
        userId,
        nowMs,
        message.id,
        message.channelId,
        message.seq,
        message.createdAt,
        preview,
        nowMs + GROUP_DIGEST_WINDOW_MS,
      );
    return true;
  });
}

function itemOf(row: DigestRow, groupId: string): GroupDigestQueueItem {
  return {
    userId: row.user_id,
    attempts: row.attempts,
    delivery: {
      groupId,
      count: row.message_count,
      channelId: row.last_channel_id,
      seq: row.last_seq,
      messageId: row.last_message_id,
      preview: row.preview,
      at: row.last_at,
    },
  };
}

/**
 * 到期的摘要窗口（一次至多 100 条，剩下的下一轮 alarm 接着搬）搬进 outbox 并删窗口行，同一事务。返回搬了几条。
 * 搬走后同一人再来新消息开新窗口，不会被在途投递吞掉计数。
 */
export function flushDueGroupDigests(storage: ChannelStorage, nowMs: number): number {
  return storage.transactionSync(() => {
    const profile = readGroupProfileRow(storage);
    if (profile === null) return 0;
    const rows = storage.sql
      .exec<DigestRow>(
        "SELECT * FROM group_digest_queue WHERE next_attempt_at <= ? ORDER BY next_attempt_at LIMIT 100",
        nowMs,
      )
      .toArray();
    for (const row of rows) {
      const { userId, delivery } = itemOf(row, profile.group_id);
      enqueue(storage.sql, GROUP_DIGEST_TOPIC, { userId, delivery }, { now: nowMs, trace: null });
      storage.sql.exec("DELETE FROM group_digest_queue WHERE user_id = ?", userId);
    }
    return rows.length;
  });
}

/** 最早的下次投递时刻（null = 空）。 */
export function nextGroupDigestAt(storage: ChannelStorage): number | null {
  return storage.sql
    .exec<{ at: number | null }>("SELECT MIN(next_attempt_at) AS at FROM group_digest_queue")
    .one().at;
}

/** 测试 / 运维读：当前待发摘要（不外露给客户端）。 */
export function pendingGroupDigests(storage: ChannelStorage): readonly GroupDigestQueueItem[] {
  const profile = readGroupProfileRow(storage);
  if (profile === null) return [];
  return storage.sql
    .exec<DigestRow>("SELECT * FROM group_digest_queue ORDER BY user_id")
    .toArray()
    .map((row) => itemOf(row, profile.group_id));
}
