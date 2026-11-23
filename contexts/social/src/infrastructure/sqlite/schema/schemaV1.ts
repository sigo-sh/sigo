// SocialDirectConversation DO SQLite schema 版本 1（ADR-0235，SIGLA-1922）。每个私信会话一个 DO 实例（群频道走群 DO，ADR-0281 §7），
// 消息正文只住这里；频道目录、成员与未读游标在 SOCIAL_DB。每个元素恰一条语句。
// 🔒 只增不改（ADR-0188 §2.7）：已发布版本一个字都不许动，apps/server 的 doMigrations 快照闸守；新变更一律加新版本。
//
// 同步协议（ADR-0235 §协议契约，对齐 ADR-0229）由下面几道触发器在库层兜底，处理器写法因此只有一种：
//   1. 先 `UPDATE channel_head SET version = version + 1[, last_seq = last_seq + 1]`；
//   2. 再写消息行，`messages.version` 盖成新的 head.version（插入时 `seq` = 新的 head.last_seq）；
//   3. 表情 / 置顶这类挂在消息上的写入，要求被动的消息已盖上本次的 head.version。
// 顺序错了、漏了 bump、改了不可变列，事务整体 ABORT。库层分不出「同一次写入里的第二条 UPDATE」与「下一次写入忘了 bump」：
// 被改的消息恰好已是 head 版本时，漏 bump 拦不住——这一种只能靠处理器单测守。

export const SCHEMA_V1_STATEMENTS: readonly string[] = [
  `CREATE TABLE schema_migrations (
  version INTEGER PRIMARY KEY,
  applied_at TEXT NOT NULL
)`,
  // 单行同步头。version = 变更时钟；reset_version 之前的客户端副本作废；last_seq = 最后一条消息的插入序。
  `CREATE TABLE channel_head (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  version INTEGER NOT NULL DEFAULT 0 CHECK (version >= 0),
  reset_version INTEGER NOT NULL DEFAULT 0 CHECK (reset_version >= 0 AND reset_version <= version),
  last_seq INTEGER NOT NULL DEFAULT 0 CHECK (last_seq >= 0 AND last_seq <= version)
)`,
  `INSERT INTO channel_head (id, version, reset_version, last_seq) VALUES (1, 0, 0, 0)`,
  `CREATE TRIGGER channel_head_forward_only BEFORE UPDATE ON channel_head
WHEN NEW.version < OLD.version OR NEW.reset_version < OLD.reset_version OR NEW.last_seq < OLD.last_seq
BEGIN
  SELECT RAISE(ABORT, 'channel_head only moves forward');
END`,
  `CREATE TRIGGER channel_head_permanent BEFORE DELETE ON channel_head
BEGIN
  SELECT RAISE(ABORT, 'channel_head is permanent');
END`,
  // seq = 插入序（不变，只做排序与未读计数）；message_id = 客户端 ULID 幂等键；version = 本条最后一次变更时的 head 版本。
  // sender_id 只认真人 user_id（Bot 产出靠 card 分享）；软删只清正文与卡片快照，行永久保留。
  `CREATE TABLE messages (
  seq INTEGER PRIMARY KEY CHECK (seq >= 1),
  message_id TEXT NOT NULL UNIQUE,
  version INTEGER NOT NULL CHECK (version >= 1),
  sender_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('text','card','system')),
  body TEXT CHECK (body IS NULL OR length(body) BETWEEN 1 AND 4000),
  card_kind TEXT CHECK (card_kind IS NULL OR card_kind IN ('position','order','bot_run','strategy','market')),
  card_ref TEXT,
  card_payload_json TEXT,
  reply_to_seq INTEGER REFERENCES messages (seq) CHECK (reply_to_seq IS NULL OR reply_to_seq < seq),
  created_at TEXT NOT NULL,
  edited_at TEXT,
  deleted_at TEXT,
  CHECK ((kind = 'card') = (card_kind IS NOT NULL)),
  CHECK (card_kind IS NOT NULL OR (card_ref IS NULL AND card_payload_json IS NULL)),
  CHECK (kind <> 'text' OR deleted_at IS NOT NULL OR body IS NOT NULL),
  CHECK (deleted_at IS NULL OR (body IS NULL AND card_payload_json IS NULL))
)`,
  `CREATE INDEX messages_version ON messages (version)`,
  `CREATE TRIGGER messages_append_at_head BEFORE INSERT ON messages
WHEN NEW.seq IS NOT (SELECT last_seq FROM channel_head WHERE id = 1)
  OR NEW.version IS NOT (SELECT version FROM channel_head WHERE id = 1)
BEGIN
  SELECT RAISE(ABORT, 'messages: bump channel_head first, then insert seq = last_seq and version = head version');
END`,
  `CREATE TRIGGER messages_stamp_on_change BEFORE UPDATE ON messages
WHEN NEW.seq IS NOT OLD.seq
  OR NEW.message_id IS NOT OLD.message_id
  OR NEW.sender_id IS NOT OLD.sender_id
  OR NEW.kind IS NOT OLD.kind
  OR NEW.created_at IS NOT OLD.created_at
  OR NEW.version < OLD.version
  OR NEW.version IS NOT (SELECT version FROM channel_head WHERE id = 1)
BEGIN
  SELECT RAISE(ABORT, 'messages: identity columns are immutable and every change must carry the bumped head version');
END`,
  `CREATE TRIGGER messages_permanent BEFORE DELETE ON messages
BEGIN
  SELECT RAISE(ABORT, 'messages are permanent; soft-delete clears the body');
END`,
  // 附件随消息一起插入（R2 object key），之后不改。
  `CREATE TABLE message_attachments (
  seq INTEGER NOT NULL REFERENCES messages (seq),
  position INTEGER NOT NULL CHECK (position >= 0),
  kind TEXT NOT NULL CHECK (kind IN ('image','file')),
  object_key TEXT NOT NULL CHECK (length(object_key) BETWEEN 1 AND 512),
  mime TEXT NOT NULL CHECK (length(mime) BETWEEN 1 AND 127),
  size INTEGER NOT NULL CHECK (size >= 0),
  width INTEGER CHECK (width IS NULL OR width > 0),
  height INTEGER CHECK (height IS NULL OR height > 0),
  PRIMARY KEY (seq, position)
)`,
  // 主键前缀即 (seq) 索引，不另建。
  `CREATE TABLE message_reactions (
  seq INTEGER NOT NULL REFERENCES messages (seq),
  user_id TEXT NOT NULL,
  emoji TEXT NOT NULL CHECK (length(emoji) BETWEEN 1 AND 64),
  created_at TEXT NOT NULL,
  PRIMARY KEY (seq, user_id, emoji)
)`,
  // 表情的替换走带版本守护的 DELETE / INSERT，禁止 UPDATE 绕过同步协议。
  `CREATE TRIGGER message_reactions_no_update BEFORE UPDATE ON message_reactions
BEGIN
  SELECT RAISE(ABORT, 'message_reactions: delete and insert instead of update');
END`,
  `CREATE TRIGGER message_reactions_insert_stamped BEFORE INSERT ON message_reactions
WHEN (SELECT version FROM messages WHERE seq = NEW.seq) IS NOT (SELECT version FROM channel_head WHERE id = 1)
BEGIN
  SELECT RAISE(ABORT, 'message_reactions: stamp the message with the bumped head version first');
END`,
  `CREATE TRIGGER message_reactions_delete_stamped BEFORE DELETE ON message_reactions
WHEN (SELECT version FROM messages WHERE seq = OLD.seq) IS NOT (SELECT version FROM channel_head WHERE id = 1)
BEGIN
  SELECT RAISE(ABORT, 'message_reactions: stamp the message with the bumped head version first');
END`,
  `CREATE TABLE message_mentions (
  seq INTEGER NOT NULL REFERENCES messages (seq),
  user_id TEXT NOT NULL,
  PRIMARY KEY (seq, user_id)
)`,
  `CREATE TABLE channel_pins (
  seq INTEGER PRIMARY KEY REFERENCES messages (seq),
  pinned_by TEXT NOT NULL,
  pinned_at TEXT NOT NULL
)`,
  `CREATE TRIGGER channel_pins_no_update BEFORE UPDATE ON channel_pins
BEGIN
  SELECT RAISE(ABORT, 'channel_pins: delete and insert instead of update');
END`,
  `CREATE TRIGGER channel_pins_insert_stamped BEFORE INSERT ON channel_pins
WHEN (SELECT version FROM messages WHERE seq = NEW.seq) IS NOT (SELECT version FROM channel_head WHERE id = 1)
BEGIN
  SELECT RAISE(ABORT, 'channel_pins: stamp the message with the bumped head version first');
END`,
  `CREATE TRIGGER channel_pins_delete_stamped BEFORE DELETE ON channel_pins
WHEN (SELECT version FROM messages WHERE seq = OLD.seq) IS NOT (SELECT version FROM channel_head WHERE id = 1)
BEGIN
  SELECT RAISE(ABORT, 'channel_pins: stamp the message with the bumped head version first');
END`,
];
