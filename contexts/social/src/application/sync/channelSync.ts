// 频道消息的写入与同步判定（ADR-0235 §协议契约），跑在 SocialDirectConversation DO 的 `ChannelStorage` 上。服务端经 `/server` 门用；
// `/testing` 门的内存假 DO 也跑这一份，契约测试测的就是将来线上的判定。
//
// 写法只有一种（schema 触发器兜底）：同一 `transactionSync` 里先 bump `channel_head.version`（插入再 bump `last_seq`），
// 再写消息行并盖新 version。`version` 是变更时钟，`seq` 只做排序 / 翻页 / 未读。
import { dmEntitiesJsonOf, dmEntitiesOfJson, type DmWireEntity } from "../../domain/dm/dmEntities";
import { isDmImageOnlyBody } from "../../domain/dm/dmMedia";
import { dmMessageMediaVisibleTo } from "../../domain/dm/dmModerationView";
import type { AttachmentKind, CardKind, MessageKind } from "../../domain/social.types";
import {
  CHANNEL_PAGE_SIZE,
  CHANNEL_SYNC_FRAME,
  type ChannelAttachmentView,
  type ChannelCursor,
  type ChannelLoadOlderResult,
  type ChannelMessageView,
  type ChannelReactionView,
  type ChannelSyncFrame,
} from "../../domain/value-objects/channelSyncProtocol";
import { readChannelHead } from "../../infrastructure/sqlite/channelHead";
import type { ChannelStorage, SqlRow } from "../../infrastructure/sqlite/sqlStorage";

interface MessageRow extends SqlRow {
  readonly seq: number;
  readonly message_id: string;
  readonly version: number;
  readonly sender_id: string;
  readonly kind: string;
  readonly body: string | null;
  readonly card_kind: string | null;
  readonly card_ref: string | null;
  readonly card_payload_json: string | null;
  readonly reply_to_seq: number | null;
  readonly created_at: string;
  readonly edited_at: string | null;
  readonly deleted_at: string | null;
  /** 运营处置状态（v9，SIGLA-2344）。 */
  readonly moderation: "visible" | "held" | "removed";
  /** 正文 entity（v12，SIG-249）；NULL = 存量消息。 */
  readonly entities_json: string | null;
}

const COLUMNS =
  "seq, message_id, version, sender_id, kind, body, card_kind, card_ref, card_payload_json, reply_to_seq, created_at, edited_at, deleted_at, moderation, entities_json";

interface ReactionRow extends SqlRow {
  readonly seq: number;
  readonly user_id: string;
  readonly emoji: string;
}

interface AttachmentRow extends SqlRow {
  readonly seq: number;
  readonly position: number;
  readonly kind: string;
  readonly object_key: string;
  readonly mime: string;
  readonly size: number;
  readonly width: number | null;
  readonly height: number | null;
}

const ATTACHMENT_COLUMNS = "seq, position, kind, object_key, mime, size, width, height";

function emptyAttachments(): readonly ChannelAttachmentView[] {
  return [];
}

function emptyReactions(): readonly ChannelReactionView[] {
  return [];
}

/** 一批消息的表情（一条 SQL，按 first-seen 聚合；组内按 userId 升序，稳定可 diff）。 */
function reactionsForSeq(
  storage: ChannelStorage,
  seqs: readonly number[],
): Map<number, ChannelReactionView[]> {
  const grouped = new Map<number, Map<string, string[]>>();
  if (seqs.length === 0) return new Map();
  const placeholders = seqs.map(() => "?").join(",");
  for (const row of storage.sql
    .exec<ReactionRow>(
      `SELECT seq, user_id, emoji FROM message_reactions WHERE seq IN (${placeholders})
ORDER BY created_at, user_id, emoji`,
      ...seqs,
    )
    .toArray()) {
    const byEmoji = grouped.get(row.seq) ?? new Map<string, string[]>();
    const users = byEmoji.get(row.emoji) ?? [];
    if (!users.includes(row.user_id)) users.push(row.user_id);
    byEmoji.set(row.emoji, users);
    grouped.set(row.seq, byEmoji);
  }
  return new Map(
    [...grouped].map(([seq, byEmoji]) => [
      seq,
      [...byEmoji].map(([emoji, userIds]) => ({ emoji, userIds: [...userIds].sort() })),
    ]),
  );
}

function toView(
  row: MessageRow,
  reactions: readonly ChannelReactionView[] = emptyReactions(),
  attachments: readonly ChannelAttachmentView[] = emptyAttachments(),
): ChannelMessageView {
  return {
    id: row.message_id,
    seq: row.seq,
    version: row.version,
    senderId: row.sender_id,
    kind: row.kind as MessageKind,
    body: isDmImageOnlyBody(row.body) ? null : row.body,
    cardKind: row.card_kind as CardKind | null,
    cardRef: row.card_ref,
    cardPayloadJson: row.card_payload_json,
    replyToSeq: row.reply_to_seq,
    createdAt: row.created_at,
    editedAt: row.edited_at,
    deletedAt: row.deleted_at,
    reactions,
    attachments,
    ...(row.entities_json === null ? {} : { entities: dmEntitiesOfJson(row.entities_json) }),
    ...(row.moderation === "visible" ? {} : { moderation: row.moderation }),
  };
}

/** 一批消息的附件（一条 SQL，按 position 排序；不含对象 key）。 */
function attachmentsForSeq(
  storage: ChannelStorage,
  seqs: readonly number[],
): Map<number, ChannelAttachmentView[]> {
  const grouped = new Map<number, ChannelAttachmentView[]>();
  if (seqs.length === 0) return grouped;
  const placeholders = seqs.map(() => "?").join(",");
  for (const row of storage.sql
    .exec<AttachmentRow>(
      `SELECT ${ATTACHMENT_COLUMNS} FROM message_attachments WHERE seq IN (${placeholders})
ORDER BY seq, position`,
      ...seqs,
    )
    .toArray()) {
    const list = grouped.get(row.seq) ?? [];
    list.push({
      position: row.position,
      kind: row.kind as AttachmentKind,
      mime: row.mime,
      size: row.size,
      width: row.width,
      height: row.height,
    });
    grouped.set(row.seq, list);
  }
  return grouped;
}

/** 行集合 → 视图（表情与附件各一次查齐，避免逐条 N+1）。 */
function toViews(storage: ChannelStorage, rows: readonly MessageRow[]): ChannelMessageView[] {
  const seqs = rows.map((row) => row.seq);
  const reactions = reactionsForSeq(storage, seqs);
  const attachments = attachmentsForSeq(storage, seqs);
  return rows.map((row) =>
    toView(
      row,
      reactions.get(row.seq) ?? emptyReactions(),
      attachments.get(row.seq) ?? emptyAttachments(),
    ),
  );
}

export interface AppendChannelMessageInput {
  /** 客户端 ULID 幂等键。 */
  readonly messageId: string;
  readonly senderId: string;
  readonly kind: MessageKind;
  readonly body: string | null;
  readonly cardKind?: CardKind | null;
  readonly cardRef?: string | null;
  readonly cardPayloadJson?: string | null;
  readonly replyToSeq?: number | null;
  readonly createdAt: string;
  /** 已校验的正文 entity（SIG-249）：数组已按区间排好、无重叠。 */
  readonly entities?: readonly DmWireEntity[];
}

/** 追加一条消息：bump version 与 last_seq，插入 seq = 新 last_seq、version = 新 version。返回写入的行。 */
export function appendChannelMessage(
  storage: ChannelStorage,
  input: AppendChannelMessageInput,
): ChannelMessageView {
  return storage.transactionSync(() => appendChannelMessageInTransaction(storage, input));
}

/** 同 `appendChannelMessage`，但不自开事务：给要在同一 `transactionSync` 里连带写别的表（outbox、成员游标）的用例用。 */
export function appendChannelMessageInTransaction(
  storage: ChannelStorage,
  input: AppendChannelMessageInput,
): ChannelMessageView {
  storage.sql.exec(
    "UPDATE channel_head SET version = version + 1, last_seq = last_seq + 1 WHERE id = 1",
  );
  const head = readChannelHead(storage);
  storage.sql.exec(
    `INSERT INTO messages (seq, message_id, version, sender_id, kind, body, card_kind, card_ref, card_payload_json, reply_to_seq, created_at, entities_json)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    head.lastSeq,
    input.messageId,
    head.version,
    input.senderId,
    input.kind,
    input.body,
    input.cardKind ?? null,
    input.cardRef ?? null,
    input.cardPayloadJson ?? null,
    input.replyToSeq ?? null,
    input.createdAt,
    dmEntitiesJsonOf(input.entities ?? []),
  );
  return readMessageBySeq(storage, head.lastSeq);
}

/** 按幂等键读一条（不存在 → null）。 */
export function findChannelMessageById(
  storage: ChannelStorage,
  messageId: string,
): ChannelMessageView | null {
  const [row] = storage.sql
    .exec<MessageRow>(`SELECT ${COLUMNS} FROM messages WHERE message_id = ?`, messageId)
    .toArray();
  return row
    ? toView(
        row,
        reactionsForSeq(storage, [row.seq]).get(row.seq) ?? emptyReactions(),
        attachmentsForSeq(storage, [row.seq]).get(row.seq) ?? emptyAttachments(),
      )
    : null;
}

/** 按 seq 读一条（不存在 → null）。编辑 / 撤回 / 表情 / 回复目标校验用。 */
export function findChannelMessageBySeq(
  storage: ChannelStorage,
  seq: number,
): ChannelMessageView | null {
  const [row] = storage.sql
    .exec<MessageRow>(`SELECT ${COLUMNS} FROM messages WHERE seq = ?`, seq)
    .toArray();
  return row
    ? toView(
        row,
        reactionsForSeq(storage, [row.seq]).get(row.seq) ?? emptyReactions(),
        attachmentsForSeq(storage, [row.seq]).get(row.seq) ?? emptyAttachments(),
      )
    : null;
}

/** 某段 seq 区间的消息（运营审核上下文 ±N 用；含墓碑，按 seq 升序）。 */
export function channelMessagesBetweenSeqs(
  storage: ChannelStorage,
  fromSeq: number,
  toSeq: number,
): ChannelMessageView[] {
  const rows = storage.sql
    .exec<MessageRow>(
      `SELECT ${COLUMNS} FROM messages WHERE seq BETWEEN ? AND ? ORDER BY seq`,
      fromSeq,
      toSeq,
    )
    .toArray();
  return toViews(storage, rows);
}

/** 一条消息的私有 R2 对象坐标（举报复制证据、撤回删除原件用；不出 Worker / DO）。 */
export function messageAttachmentObjectKeys(
  storage: ChannelStorage,
  seq: number,
): { readonly position: number; readonly objectKey: string }[] {
  return storage.sql
    .exec<{ position: number; object_key: string }>(
      "SELECT position, object_key FROM message_attachments WHERE seq = ? ORDER BY position",
      seq,
    )
    .toArray()
    .map((row) => ({ position: row.position, objectKey: row.object_key }));
}

/** 编辑正文：bump version，再把这条盖成新 version（客户端下次握手 / 增量帧里收到被修改的这条）。 */
export function editChannelMessage(
  storage: ChannelStorage,
  input: { readonly seq: number; readonly body: string; readonly editedAt: string },
): ChannelMessageView {
  return storage.transactionSync(() => editChannelMessageInTransaction(storage, input));
}

export function editChannelMessageInTransaction(
  storage: ChannelStorage,
  input: {
    readonly seq: number;
    readonly body: string;
    readonly editedAt: string;
    /** 按新正文重算后的 entity（SIG-249）；不给 = 保留原区间（只有测试 / 假 DO 会这么用）。 */
    readonly entities?: readonly DmWireEntity[];
  },
): ChannelMessageView {
  stampMessageForChange(storage, input.seq);
  if (input.entities === undefined) {
    storage.sql.exec(
      "UPDATE messages SET body = ?, edited_at = ? WHERE seq = ?",
      input.body,
      input.editedAt,
      input.seq,
    );
  } else {
    storage.sql.exec(
      "UPDATE messages SET body = ?, edited_at = ?, entities_json = ? WHERE seq = ?",
      input.body,
      input.editedAt,
      dmEntitiesJsonOf(input.entities),
      input.seq,
    );
  }
  return readMessageBySeq(storage, input.seq);
}

/**
 * 撤回（软删，SIGLA-2139）：bump version → 盖上这条 → 清正文、卡片引用与卡片快照、写 `deleted_at` → 删掉这条上的表情。
 * 行永久保留（墓碑），`kind` / `card_kind` 不动（schema 要求卡片的 kind 与 card_kind 一致），但正文与快照都不留。
 */
export function unsendChannelMessage(
  storage: ChannelStorage,
  input: { readonly seq: number; readonly deletedAt: string },
): ChannelMessageView {
  return storage.transactionSync(() => unsendChannelMessageInTransaction(storage, input));
}

export function unsendChannelMessageInTransaction(
  storage: ChannelStorage,
  input: { readonly seq: number; readonly deletedAt: string },
): ChannelMessageView {
  stampMessageForChange(storage, input.seq);
  storage.sql.exec(
    "UPDATE messages SET body = NULL, card_ref = NULL, card_payload_json = NULL, entities_json = NULL, deleted_at = ? WHERE seq = ?",
    input.deletedAt,
    input.seq,
  );
  storage.sql.exec("DELETE FROM message_reactions WHERE seq = ?", input.seq);
  storage.sql.exec("DELETE FROM message_attachments WHERE seq = ?", input.seq);
  return readMessageBySeq(storage, input.seq);
}

/**
 * 加 / 取消一条表情（SIGLA-2139）。表情挂在消息上，按 schema 的同步协议：先 bump head version 并盖上这条消息，
 * 再写 `message_reactions`（触发器要求被动的消息已盖本次 head 版本）。已存在 / 不存在时原样返回（幂等）。
 */
export function setChannelMessageReaction(
  storage: ChannelStorage,
  input: {
    readonly seq: number;
    readonly userId: string;
    readonly emoji: string;
    readonly active: boolean;
    readonly now: string;
  },
): ChannelMessageView {
  return storage.transactionSync(() => setChannelMessageReactionInTransaction(storage, input));
}

export function setChannelMessageReactionInTransaction(
  storage: ChannelStorage,
  input: {
    readonly seq: number;
    readonly userId: string;
    readonly emoji: string;
    readonly active: boolean;
    readonly now: string;
  },
): ChannelMessageView {
  const existing = storage.sql
    .exec<{ n: number }>(
      "SELECT COUNT(*) AS n FROM message_reactions WHERE seq = ? AND user_id = ? AND emoji = ?",
      input.seq,
      input.userId,
      input.emoji,
    )
    .one().n;
  if ((input.active && existing > 0) || (!input.active && existing === 0))
    return readMessageBySeq(storage, input.seq);
  stampMessageForChange(storage, input.seq);
  if (input.active)
    storage.sql.exec(
      "INSERT INTO message_reactions (seq, user_id, emoji, created_at) VALUES (?, ?, ?, ?)",
      input.seq,
      input.userId,
      input.emoji,
      input.now,
    );
  else
    storage.sql.exec(
      "DELETE FROM message_reactions WHERE seq = ? AND user_id = ? AND emoji = ?",
      input.seq,
      input.userId,
      input.emoji,
    );
  return readMessageBySeq(storage, input.seq);
}

/** bump head version，并把这条消息盖成新版本（表情 / 编辑 / 撤回的公共前置，触发器要求）。 */
function stampMessageForChange(storage: ChannelStorage, seq: number): void {
  storage.sql.exec("UPDATE channel_head SET version = version + 1 WHERE id = 1");
  storage.sql.exec(
    "UPDATE messages SET version = (SELECT version FROM channel_head WHERE id = 1) WHERE seq = ?",
    seq,
  );
}

/** 让所有旧副本作废（如批量治理后的整频道重放）：把 `reset_version` 推到当前 version。 */
export function invalidateChannelReplicas(storage: ChannelStorage): void {
  storage.transactionSync(() => {
    storage.sql.exec("UPDATE channel_head SET reset_version = version WHERE id = 1");
  });
}

/** 消息附件写入（SIGLA-2144）：与消息插入同一事务。 */
export function insertChannelMessageAttachmentInTransaction(
  storage: ChannelStorage,
  input: {
    readonly seq: number;
    readonly position: number;
    readonly kind: AttachmentKind;
    readonly objectKey: string;
    readonly mime: string;
    readonly size: number;
    readonly width: number | null;
    readonly height: number | null;
  },
): void {
  storage.sql.exec(
    "INSERT INTO message_attachments (seq, position, kind, object_key, mime, size, width, height) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    input.seq,
    input.position,
    input.kind,
    input.objectKey,
    input.mime,
    input.size,
    input.width,
    input.height,
  );
}

/** 撤回时清空附件（对象留在 R2，但没有任何读路径能再取到它；墓碑上不挂图）。 */
export function clearChannelMessageAttachmentsInTransaction(
  storage: ChannelStorage,
  seq: number,
): void {
  storage.sql.exec("DELETE FROM message_attachments WHERE seq = ?", seq);
}

/**
 * 读取一条消息某个位置的附件对象坐标（SIGLA-2144 媒体读路由用）：不存在 / 已撤回 → null。
 * 调用方必须先校验成员（本函数不判权限）。
 */
export function findChannelMessageAttachment(
  storage: ChannelStorage,
  messageId: string,
  position: number,
  viewerId: string,
): { readonly objectKey: string; readonly mime: string } | null {
  const [row] = storage.sql
    .exec<{
      object_key: string;
      mime: string;
      sender_id: string;
      moderation: "visible" | "held" | "removed";
    }>(
      `SELECT a.object_key, a.mime, m.sender_id, m.moderation FROM message_attachments a
JOIN messages m ON m.seq = a.seq
WHERE m.message_id = ? AND m.deleted_at IS NULL AND a.position = ?`,
      messageId,
      position,
    )
    .toArray();
  // 运营删除 / 待审（SIGLA-2344）：删除后谁都读不到，待审只有作者能读。
  if (!row || !dmMessageMediaVisibleTo(row.moderation, row.sender_id, viewerId)) return null;
  return { objectKey: row.object_key, mime: row.mime };
}

/**
 * 运营处置一条私信消息（SIGLA-2344）：只改 `moderation` 一列，正文与附件原样保留（申诉成立可恢复）。
 * 已撤回的消息没有可处置内容 → null；状态没变（幂等）→ 原样返回、不 bump 版本。
 */
export function setChannelMessageModerationInTransaction(
  storage: ChannelStorage,
  input: { readonly seq: number; readonly moderation: "visible" | "held" | "removed" },
): { readonly message: ChannelMessageView; readonly changed: boolean } | null {
  {
    const [row] = storage.sql
      .exec<{ moderation: string; deleted_at: string | null }>(
        "SELECT moderation, deleted_at FROM messages WHERE seq = ?",
        input.seq,
      )
      .toArray();
    if (row === undefined || row.deleted_at !== null) return null;
    if (row.moderation === input.moderation)
      return { message: readMessageBySeq(storage, input.seq), changed: false };
    stampMessageForChange(storage, input.seq);
    storage.sql.exec(
      "UPDATE messages SET moderation = ? WHERE seq = ?",
      input.moderation,
      input.seq,
    );
    return { message: readMessageBySeq(storage, input.seq), changed: true };
  }
}

function readMessageBySeq(storage: ChannelStorage, seq: number): ChannelMessageView {
  const row = storage.sql
    .exec<MessageRow>(`SELECT ${COLUMNS} FROM messages WHERE seq = ?`, seq)
    .one();
  return toView(
    row,
    reactionsForSeq(storage, [seq]).get(seq) ?? emptyReactions(),
    attachmentsForSeq(storage, [seq]).get(seq) ?? emptyAttachments(),
  );
}

function recentMessages(
  storage: ChannelStorage,
  limit: number,
  clearedBoundary = 0,
): ChannelMessageView[] {
  return toViews(
    storage,
    storage.sql
      .exec<MessageRow>(
        `SELECT ${COLUMNS} FROM messages WHERE seq > ? ORDER BY seq DESC LIMIT ?`,
        clearedBoundary,
        limit + 1,
      )
      .toArray()
      .reverse(),
  );
}

function resetFrame(
  storage: ChannelStorage,
  version: number,
  readBoundary: number,
  clearedBoundary = 0,
): ChannelSyncFrame {
  const recent = recentMessages(storage, CHANNEL_PAGE_SIZE, clearedBoundary);
  const hasOlder = recent.length > CHANNEL_PAGE_SIZE;
  return {
    type: CHANNEL_SYNC_FRAME,
    mode: "reset",
    messages: hasOlder ? recent.slice(1) : recent,
    version,
    hasOlder,
    readBoundary,
  };
}

/** version 大于 `since` 的消息（至多 `limit` 条，按 seq 正序）：新增与被修改都在内。 */
export function changedChannelMessagesSince(
  storage: ChannelStorage,
  since: number,
  limit: number,
  clearedBoundary = 0,
): ChannelMessageView[] {
  return toViews(
    storage,
    storage.sql
      .exec<MessageRow>(
        `SELECT ${COLUMNS} FROM messages WHERE version > ? AND seq > ? ORDER BY seq ASC LIMIT ?`,
        since,
        clearedBoundary,
        limit,
      )
      .toArray(),
  );
}

/**
 * 连上那一帧（ADR-0235 §协议契约）：游标连续（`lastMessageId` 还在、版本不超前于 head、不早于 `reset_version`、变更 ≤ 50 条）
 * → delta，否则 reset（客户端丢弃本地副本）。`readBoundary` 是这个成员的 `last_read_seq`，由调用方从 SOCIAL_DB 读来。
 */
export function planChannelSync(
  storage: ChannelStorage,
  since: ChannelCursor | null,
  readBoundary: number,
  clearedBoundary = 0,
): ChannelSyncFrame {
  const head = readChannelHead(storage);
  if (since === null || since.version > head.version || since.version < head.resetVersion)
    return resetFrame(storage, head.version, readBoundary, clearedBoundary);
  const known = storage.sql
    .exec<{ seq: number }>("SELECT seq FROM messages WHERE message_id = ?", since.lastMessageId)
    .toArray();
  // 清空记录之后本地副本还停在旧消息上：强制 reset，只回清空游标之后的内容。
  if (known.length === 0 || known[0]!.seq <= clearedBoundary)
    return resetFrame(storage, head.version, readBoundary, clearedBoundary);
  const changed = changedChannelMessagesSince(
    storage,
    since.version,
    CHANNEL_PAGE_SIZE + 1,
    clearedBoundary,
  );
  if (changed.length > CHANNEL_PAGE_SIZE)
    return resetFrame(storage, head.version, readBoundary, clearedBoundary);
  return {
    type: CHANNEL_SYNC_FRAME,
    mode: "delta",
    messages: changed,
    version: head.version,
    readBoundary,
  };
}

/**
 * 向前分页：`beforeSeq` 之前（不含）的至多 `limit` 条，按 seq 正序；`beforeSeq` 不在频道里 → null（客户端走 reset）。
 * `clearedBoundary` = 本成员的清空游标，早于它（含）的消息对他不存在（SIGLA-2140）。
 */
export function loadOlderChannelMessages(
  storage: ChannelStorage,
  beforeSeq: number,
  limit: number,
  clearedBoundary = 0,
): ChannelLoadOlderResult | null {
  const anchor = storage.sql
    .exec<{ seq: number }>("SELECT seq FROM messages WHERE seq = ?", beforeSeq)
    .toArray();
  if (anchor.length === 0) return null;
  const rows = storage.sql
    .exec<MessageRow>(
      `SELECT ${COLUMNS} FROM messages WHERE seq < ? AND seq > ? ORDER BY seq DESC LIMIT ?`,
      beforeSeq,
      clearedBoundary,
      limit + 1,
    )
    .toArray()
    .reverse();
  const page = toViews(storage, rows);
  const hasOlder = page.length > limit;
  return { messages: hasOlder ? page.slice(1) : page, hasOlder };
}
