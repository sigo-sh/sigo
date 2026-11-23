// 收件箱 DO 的投影用例（ADR-0252 §14，SIGLA-2134），跑在 SocialInbox DO 的存储上：
// 收会话 DO 投来的行快照（按 (会话, version) 幂等）、记事件日志、按游标出同步帧、按保留裁日志。
import { DM_PENDING_REQUEST_CAP } from "../../domain/dm/requestPolicy";
import {
  INBOX_LOG_RETENTION,
  INBOX_SYNC_FRAME,
  type ConversationInboxUpdate,
  type InboxEntryView,
  type InboxSyncFrame,
} from "../../domain/value-objects/dmProtocol";
import type { GroupInboxEntryFrame } from "../../domain/value-objects/groupInboxProtocol";
import type { ChannelStorage, SqlRow } from "../../infrastructure/sqlite/sqlStorage";
import { groupFramesSince, groupInboxEntries } from "./groupInbox";

interface EntryRow extends SqlRow {
  readonly conversation_id: string;
  readonly kind: string;
  readonly peer_id: string | null;
  readonly version: number;
  readonly last_seq: number;
  readonly last_message_id: string | null;
  readonly last_sender_id: string | null;
  readonly preview: string | null;
  readonly last_message_at: string | null;
  readonly last_message_unsent: number;
  readonly last_message_has_image: number;
  readonly read_seq: number;
  readonly unread_count: number;
  readonly folder: string;
  readonly request_signal: string | null;
  readonly pinned_at: string | null;
  readonly muted_until: string | null;
  readonly hidden_at: string | null;
  readonly rev: number;
}

const COLUMNS =
  "conversation_id, kind, peer_id, version, last_seq, last_message_id, last_sender_id, preview, last_message_at, last_message_unsent, last_message_has_image, read_seq, unread_count, folder, request_signal, pinned_at, muted_until, hidden_at, rev";

function toView(row: EntryRow): InboxEntryView {
  return {
    conversationId: row.conversation_id,
    kind: row.kind as InboxEntryView["kind"],
    peerId: row.peer_id,
    version: row.version,
    lastSeq: row.last_seq,
    lastMessageId: row.last_message_id,
    lastSenderId: row.last_sender_id,
    preview: row.preview,
    lastMessageAt: row.last_message_at,
    lastMessageUnsent: row.last_message_unsent === 1,
    lastMessageHasImage: row.last_message_has_image === 1,
    readSeq: row.read_seq,
    unreadCount: row.unread_count,
    folder: row.folder as InboxEntryView["folder"],
    requestSignal: row.request_signal as InboxEntryView["requestSignal"],
    pinnedAt: row.pinned_at,
    mutedUntil: row.muted_until,
    hiddenAt: row.hidden_at,
    rev: row.rev,
  };
}

export function readInboxEntry(
  storage: ChannelStorage,
  conversationId: string,
): InboxEntryView | null {
  const [row] = storage.sql
    .exec<EntryRow>(
      `SELECT ${COLUMNS} FROM inbox_entries WHERE conversation_id = ?`,
      conversationId,
    )
    .toArray();
  return row ? toView(row) : null;
}

/** 列表操作（置顶 / 静音）改完一行后：推进事件日志、给这行盖新 rev，并写一条全量快照事件。须在事务内调用。 */
export function logInboxEntryChange(
  storage: ChannelStorage,
  conversationId: string,
  nowMs: number,
): InboxEntryView {
  const rev = readLogHead(storage).lastRev + 1;
  storage.sql.exec("UPDATE inbox_meta SET last_rev = ? WHERE id = 1", rev);
  storage.sql.exec(
    "UPDATE inbox_entries SET rev = ? WHERE conversation_id = ?",
    rev,
    conversationId,
  );
  const entry = readInboxEntry(storage, conversationId);
  if (entry === null) throw new Error("inbox entry vanished after update");
  storage.sql.exec(
    "INSERT INTO inbox_log (rev, conversation_id, entry_json, at) VALUES (?, ?, ?, ?)",
    rev,
    conversationId,
    JSON.stringify(entry),
    nowMs,
  );
  return entry;
}

function readLogHead(storage: ChannelStorage): { lastRev: number; prunedThroughRev: number } {
  const row = storage.sql
    .exec<{ last_rev: number; pruned_through_rev: number }>(
      "SELECT last_rev, pruned_through_rev FROM inbox_meta WHERE id = 1",
    )
    .one();
  return { lastRev: row.last_rev, prunedThroughRev: row.pruned_through_rev };
}

/**
 * 收一行投影：已存 version ≥ 来的 version → null（重复或乱序，幂等丢弃）。否则同事务 upsert 行（保留置顶 / 静音 / 隐藏）、
 * 记一条事件日志（rev = 日志头 + 1），再按待处理上限折叠最旧的请求（SIGLA-2138），最后按保留裁剪。
 * 返回主行与因上限被折进垃圾格的行（调用方全部推给在线连接）。
 */
export function applyInboxUpdate(
  storage: ChannelStorage,
  update: ConversationInboxUpdate,
  nowMs: number,
): { readonly entry: InboxEntryView; readonly folded: readonly InboxEntryView[] } | null {
  return storage.transactionSync(() => {
    const existing = readInboxEntry(storage, update.conversationId);
    if (existing !== null && existing.version >= update.version) return null;
    const rev = readLogHead(storage).lastRev + 1;
    storage.sql.exec("UPDATE inbox_meta SET last_rev = ? WHERE id = 1", rev);
    storage.sql.exec(
      `INSERT INTO inbox_entries (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?)
ON CONFLICT (conversation_id) DO UPDATE SET kind = excluded.kind, peer_id = excluded.peer_id, version = excluded.version,
  last_seq = excluded.last_seq, last_message_id = excluded.last_message_id, last_sender_id = excluded.last_sender_id,
  preview = excluded.preview, last_message_at = excluded.last_message_at, last_message_unsent = excluded.last_message_unsent,
  last_message_has_image = excluded.last_message_has_image,
  read_seq = excluded.read_seq,
  unread_count = excluded.unread_count, folder = excluded.folder, request_signal = excluded.request_signal,
  rev = excluded.rev`,
      update.conversationId,
      update.kind,
      update.peerId,
      update.version,
      update.lastSeq,
      update.lastMessageId,
      update.lastSenderId,
      update.preview,
      update.lastMessageAt,
      update.lastMessageUnsent ? 1 : 0,
      update.lastMessageHasImage ? 1 : 0,
      update.readSeq,
      update.unreadCount,
      update.folder,
      update.requestSignal,
      rev,
    );
    const entry = readInboxEntry(storage, update.conversationId);
    if (entry === null) throw new Error("inbox entry vanished after upsert");
    storage.sql.exec(
      "INSERT INTO inbox_log (rev, conversation_id, entry_json, at) VALUES (?, ?, ?, ?)",
      rev,
      update.conversationId,
      JSON.stringify(entry),
      nowMs,
    );
    const folded = foldPendingRequestsBeyondCap(storage, nowMs);
    pruneInboxLog(storage, nowMs);
    return { entry, folded };
  });
}

/**
 * 每个收件人最多保留 500 条待处理请求（ADR-0252 §3）：超出的最旧几条折叠进垃圾格——不丢行、不再占请求箱，
 * 仍可打开、接受或删除。已接受的行与垃圾格自身不计入上限（垃圾格不挤占真正的待处理名额）。
 */
function foldPendingRequestsBeyondCap(
  storage: ChannelStorage,
  nowMs: number,
): readonly InboxEntryView[] {
  const pending = storage.sql
    .exec<{ n: number }>(
      "SELECT COUNT(*) AS n FROM inbox_entries WHERE kind = 'dm' AND folder = 'requests'",
    )
    .one().n;
  const excess = pending - DM_PENDING_REQUEST_CAP;
  if (excess <= 0) return [];
  const oldest = storage.sql
    .exec<{ conversation_id: string }>(
      `SELECT conversation_id FROM inbox_entries WHERE kind = 'dm' AND folder = 'requests'
ORDER BY last_message_at ASC, conversation_id ASC LIMIT ?`,
      excess,
    )
    .toArray();
  const folded: InboxEntryView[] = [];
  for (const row of oldest) {
    const rev = readLogHead(storage).lastRev + 1;
    storage.sql.exec("UPDATE inbox_meta SET last_rev = ? WHERE id = 1", rev);
    storage.sql.exec(
      "UPDATE inbox_entries SET folder = 'spam', rev = ? WHERE conversation_id = ?",
      rev,
      row.conversation_id,
    );
    const entry = readInboxEntry(storage, row.conversation_id);
    if (entry === null) continue;
    storage.sql.exec(
      "INSERT INTO inbox_log (rev, conversation_id, entry_json, at) VALUES (?, ?, ?, ?)",
      rev,
      row.conversation_id,
      JSON.stringify(entry),
      nowMs,
    );
    folded.push(entry);
  }
  return folded;
}

/** 按保留（7 天或 1000 条）删旧事件，推进保留下界。 */
function pruneInboxLog(storage: ChannelStorage, nowMs: number): void {
  const { lastRev, prunedThroughRev } = readLogHead(storage);
  const byCount = lastRev - INBOX_LOG_RETENTION.maxEntries;
  const [byAge] = storage.sql
    .exec<{ rev: number | null }>(
      "SELECT MAX(rev) AS rev FROM inbox_log WHERE at < ?",
      nowMs - INBOX_LOG_RETENTION.maxAgeMs,
    )
    .toArray();
  const through = Math.max(prunedThroughRev, byCount, byAge?.rev ?? 0);
  if (through <= prunedThroughRev) return;
  storage.sql.exec("DELETE FROM inbox_log WHERE rev <= ?", through);
  storage.sql.exec("DELETE FROM inbox_group_log WHERE rev <= ?", through);
  storage.sql.exec("UPDATE inbox_meta SET pruned_through_rev = ? WHERE id = 1", through);
}

export function inboxEntries(storage: ChannelStorage): InboxEntryView[] {
  return storage.sql
    .exec<EntryRow>(`SELECT ${COLUMNS} FROM inbox_entries ORDER BY rev`)
    .toArray()
    .map(toView);
}

/**
 * 连上那一帧：游标在保留内（`prunedThroughRev ≤ since ≤ lastRev`）→ delta（since 之后变过的行，每会话取最新一版）；
 * 否则（没游标 / 早于保留下界 / 超前于日志头）→ reset 全量。调用方须先登记连接再调本函数（先订阅再快照）。
 */
export function planInboxSync(storage: ChannelStorage, since: number | null): InboxSyncFrame {
  const { lastRev, prunedThroughRev } = readLogHead(storage);
  if (since === null || since < prunedThroughRev || since > lastRev)
    return {
      type: INBOX_SYNC_FRAME,
      mode: "reset",
      rev: lastRev,
      entries: inboxEntries(storage),
      groups: groupInboxEntries(storage).map((entry): GroupInboxEntryFrame => ({
        groupId: entry.groupId,
        entry,
        rev: entry.rev,
      })),
    };
  const latest = new Map<string, InboxEntryView>();
  for (const row of storage.sql
    .exec<{ conversation_id: string; entry_json: string }>(
      "SELECT conversation_id, entry_json FROM inbox_log WHERE rev > ? ORDER BY rev",
      since,
    )
    .toArray())
    latest.set(row.conversation_id, JSON.parse(row.entry_json) as InboxEntryView);
  return {
    type: INBOX_SYNC_FRAME,
    mode: "delta",
    rev: lastRev,
    entries: [...latest.values()],
    groups: groupFramesSince(storage, since),
  };
}
