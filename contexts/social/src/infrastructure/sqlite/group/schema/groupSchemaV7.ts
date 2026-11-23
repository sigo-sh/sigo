// SocialGroup DO SQLite schema 版本 7（ADR-0279 §6，SIGLA-2296）：热窗口归档到 R2。
//  * `group_archive_segments`：段索引。封段分两步——先记 `sealing`（这段从此只读：不能编辑、不能点表情），
//    写完 R2 再在同一事务里改 `sealed` + 删热窗口行。段必须首尾相接（触发器守「无缺口」）。
//    `dirty_rev > rewritten_rev` = 有待重写的抹除；重写成功后 `redact_rev + 1`（进 R2 key）、`rewritten_rev` 追上。
//  * 消息不再永久留在 DO：删除触发器换成「只有已封段（sealed）的序号能离开热窗口」。
//  * 抹除（审核删除 / 注销）：已归档的先记一笔（读路径立即生效），alarm 重写段后删掉——不留永久覆盖表。
//  * 已归档消息的图片元数据留一份（会话读 / 抹除删对象要用），不挂外键（消息行已不在本库）。
//  * `group_messages.reply_deleted`：引用目标已删（目标归档后热窗口里查不到它的删态）。
//  * `group_channels.hot_bytes`：热窗口字节数，触发器随消息行增删改维护（4 GB 判据）。
// 🔒 只增不改（ADR-0188 §2.7）：已发布版本一个字都不许动，apps/server 的 doMigrations 快照闸守。

/** 一条消息行在热窗口里计的字节（行开销按 128 B 估，加上可变长的文本列）。 */
function hotBytesOf(row: "NEW" | "OLD" | "m"): string {
  return `(128 + COALESCE(length(CAST(${row}.body AS BLOB)), 0) + COALESCE(length(CAST(${row}.card_payload_json AS BLOB)), 0) + COALESCE(length(CAST(${row}.mentions_json AS BLOB)), 0) + COALESCE(length(CAST(${row}.reply_preview AS BLOB)), 0))`;
}

export const GROUP_SCHEMA_V7_STATEMENTS: readonly string[] = [
  `CREATE TABLE group_archive_segments (
  channel_id TEXT NOT NULL REFERENCES group_channels (channel_id),
  first_seq INTEGER NOT NULL CHECK (first_seq >= 1),
  last_seq INTEGER NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('sealing','sealed')),
  redact_rev INTEGER NOT NULL DEFAULT 0 CHECK (redact_rev >= 0),
  dirty_rev INTEGER NOT NULL DEFAULT 0 CHECK (dirty_rev >= 0),
  rewritten_rev INTEGER NOT NULL DEFAULT 0 CHECK (rewritten_rev >= 0),
  created_at TEXT NOT NULL,
  sealed_at TEXT,
  PRIMARY KEY (channel_id, first_seq),
  CHECK (last_seq >= first_seq),
  CHECK ((state = 'sealed') = (sealed_at IS NOT NULL)),
  CHECK (rewritten_rev <= dirty_rev)
)`,
  `CREATE UNIQUE INDEX group_archive_segments_last ON group_archive_segments (channel_id, last_seq)`,
  `CREATE TRIGGER group_archive_segments_contiguous BEFORE INSERT ON group_archive_segments
WHEN NEW.first_seq IS NOT COALESCE((SELECT MAX(last_seq) FROM group_archive_segments WHERE channel_id = NEW.channel_id), 0) + 1
BEGIN
  SELECT RAISE(ABORT, 'group_archive_segments: segments must be contiguous from seq 1');
END`,
  `DROP TRIGGER group_messages_permanent`,
  `CREATE TRIGGER group_messages_leave_only_when_sealed BEFORE DELETE ON group_messages
WHEN NOT EXISTS (
  SELECT 1 FROM group_archive_segments s
  WHERE s.channel_id = OLD.channel_id AND s.state = 'sealed' AND OLD.seq BETWEEN s.first_seq AND s.last_seq
)
BEGIN
  SELECT RAISE(ABORT, 'group_messages leave the hot window only into a sealed archive segment; soft-delete clears the body');
END`,
  `CREATE TABLE group_archive_erasures (
  channel_id TEXT NOT NULL,
  seq INTEGER NOT NULL CHECK (seq >= 1),
  erased_at TEXT NOT NULL,
  PRIMARY KEY (channel_id, seq)
)`,
  `CREATE TABLE group_archive_erased_senders (
  user_id TEXT NOT NULL PRIMARY KEY,
  erased_at TEXT NOT NULL
)`,
  `CREATE TABLE group_archived_attachments (
  message_id TEXT NOT NULL,
  position INTEGER NOT NULL CHECK (position BETWEEN 0 AND 3),
  channel_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  sender_id TEXT NOT NULL,
  object_key TEXT NOT NULL UNIQUE,
  mime TEXT NOT NULL CHECK (mime IN ('image/jpeg','image/png','image/webp')),
  moderation TEXT NOT NULL CHECK (moderation IN ('visible','held','removed')),
  PRIMARY KEY (message_id, position)
)`,
  `CREATE INDEX group_archived_attachments_message ON group_archived_attachments (channel_id, seq)`,
  `CREATE INDEX group_archived_attachments_sender ON group_archived_attachments (sender_id)`,
  // 引用目标已被撤回 / 抹除（目标归档后热窗口里查不到它的删态，记在引用方自己身上）。
  `ALTER TABLE group_messages ADD COLUMN reply_deleted INTEGER NOT NULL DEFAULT 0 CHECK (reply_deleted IN (0,1))`,
  `UPDATE group_messages SET reply_deleted = 1 WHERE reply_to_seq IS NOT NULL AND EXISTS (
  SELECT 1 FROM group_messages t WHERE t.channel_id = group_messages.channel_id AND t.seq = group_messages.reply_to_seq AND t.deleted_at IS NOT NULL
)`,
  `ALTER TABLE group_channels ADD COLUMN hot_bytes INTEGER NOT NULL DEFAULT 0`,
  `UPDATE group_channels SET hot_bytes = COALESCE((
  SELECT SUM(${hotBytesOf("m")})
  FROM group_messages m WHERE m.channel_id = group_channels.channel_id
), 0)`,
  `CREATE TRIGGER group_messages_hot_bytes_insert AFTER INSERT ON group_messages
BEGIN
  UPDATE group_channels SET hot_bytes = hot_bytes + ${hotBytesOf("NEW")} WHERE channel_id = NEW.channel_id;
END`,
  `CREATE TRIGGER group_messages_hot_bytes_update AFTER UPDATE ON group_messages
BEGIN
  UPDATE group_channels SET hot_bytes = hot_bytes - ${hotBytesOf("OLD")} + ${hotBytesOf("NEW")} WHERE channel_id = NEW.channel_id;
END`,
  `CREATE TRIGGER group_messages_hot_bytes_delete AFTER DELETE ON group_messages
BEGIN
  UPDATE group_channels SET hot_bytes = hot_bytes - ${hotBytesOf("OLD")} WHERE channel_id = OLD.channel_id;
END`,
];
