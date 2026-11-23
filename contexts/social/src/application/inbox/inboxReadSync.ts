// 私信已读同步的合并队列（ADR-0252 §14，SIGLA-2143）：跑在 SocialInbox DO 的存储上。任一设备读过一个会话记一行，
// 每用户 30 秒尾部合并排一条 Queue 消息，消费时整批取走。规则本身在 `domain/dm/dmPushPolicy`。
import {
  DM_READ_SYNC_MAX_CONVERSATIONS,
  DM_READ_SYNC_WINDOW_MS,
} from "../../domain/dm/dmPushPolicy";
import type { ChannelStorage } from "../../infrastructure/sqlite/sqlStorage";

/** 在途的已读同步超过这么久还没被取走 = Queue 消息丢了，下一次已读重新排。 */
const DM_READ_SYNC_STALE_MS = 5 * 60_000;

/**
 * 记下一次已读，并判断要不要往 Queue 排一条同步：没有在途的（或在途的已失联）→ 排，延迟到上次取走 + 窗口
 *（安静时立即发，窗口内的后续已读都并进这一条，尾部合并）；已有在途的 → 只记行。返回要排的延迟秒数或 null。
 * 返回非 null 时调用方在同一事务里 {@link markInboxReadSyncQueued} 并入 outbox。
 */
export function noteInboxRead(
  storage: ChannelStorage,
  conversationId: string,
  nowMs: number,
): number | null {
  storage.sql.exec(
    `INSERT INTO inbox_read_sync_pending (conversation_id, read_at) VALUES (?, ?)
ON CONFLICT (conversation_id) DO UPDATE SET read_at = excluded.read_at`,
    conversationId,
    nowMs,
  );
  const meta = readSyncMeta(storage);
  if (meta.queuedAt !== null && nowMs - meta.queuedAt < DM_READ_SYNC_STALE_MS) return null;
  const due = meta.sentAt === null ? nowMs : meta.sentAt + DM_READ_SYNC_WINDOW_MS;
  // 毫秒 → 向上取整的秒（Queue delaySeconds 只收整数）；整数运算，不经浮点。
  const waitMs = due - nowMs;
  if (waitMs <= 0) return 0;
  const remainder = waitMs % 1000;
  return (waitMs - remainder) / 1000 + (remainder === 0 ? 0 : 1);
}

/**
 * 记在途：与同步消息入 outbox 同一事务调（SIG-131）——同成同败，不会留下假的在途。
 */
export function markInboxReadSyncQueued(storage: ChannelStorage, nowMs: number): void {
  storage.sql.exec("UPDATE inbox_read_sync_meta SET queued_at = ? WHERE id = 1", nowMs);
}

/** Queue 消费时取走待同步的会话（最近读的在前，至多 {@link DM_READ_SYNC_MAX_CONVERSATIONS} 个），清空在途标记。 */
export function takeInboxReadSync(storage: ChannelStorage, nowMs: number): readonly string[] {
  return storage.transactionSync(() => {
    const rows = storage.sql
      .exec<{ conversation_id: string }>(
        "SELECT conversation_id FROM inbox_read_sync_pending ORDER BY read_at DESC, conversation_id LIMIT ?",
        DM_READ_SYNC_MAX_CONVERSATIONS,
      )
      .toArray();
    storage.sql.exec("DELETE FROM inbox_read_sync_pending");
    storage.sql.exec(
      "UPDATE inbox_read_sync_meta SET queued_at = NULL, sent_at = ? WHERE id = 1",
      nowMs,
    );
    return rows.map((row) => row.conversation_id);
  });
}

function readSyncMeta(storage: ChannelStorage): {
  readonly queuedAt: number | null;
  readonly sentAt: number | null;
} {
  const row = storage.sql
    .exec<{ queued_at: number | null; sent_at: number | null }>(
      "SELECT queued_at, sent_at FROM inbox_read_sync_meta WHERE id = 1",
    )
    .one();
  return { queuedAt: row.queued_at, sentAt: row.sent_at };
}
