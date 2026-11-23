// SocialDirectConversation DO SQLite schema 版本 2（ADR-0252 §22，SIGLA-2134）：私信让会话 DO 成为不变量的唯一权威——
// 会话元数据、成员（状态 / 已读 / 清空游标）与 fan-out outbox 都住进 DO，发送路径零 D1 读。
// 🔒 只增不改（ADR-0188 §2.7）：已发布版本一个字都不许动，apps/server 的 doMigrations 快照闸守。

export const SCHEMA_V2_STATEMENTS: readonly string[] = [
  // 单行会话元数据。私信 lo / hi 为两人 user_id 字节序（同 SOCIAL_DB 目录）；blocked_at 非空 = 任一方屏蔽，发送被拒。
  `CREATE TABLE channel_meta (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  kind TEXT NOT NULL CHECK (kind IN ('dm','group')),
  dm_user_lo TEXT,
  dm_user_hi TEXT,
  blocked_at TEXT,
  created_at TEXT NOT NULL,
  CHECK ((kind = 'dm') = (dm_user_lo IS NOT NULL AND dm_user_hi IS NOT NULL)),
  CHECK (dm_user_lo IS NULL OR dm_user_lo < dm_user_hi)
)`,
  // 私信的元数据一经写入不可改成另一对人。
  `CREATE TRIGGER channel_meta_identity_immutable BEFORE UPDATE ON channel_meta
WHEN NEW.kind IS NOT OLD.kind OR NEW.dm_user_lo IS NOT OLD.dm_user_lo OR NEW.dm_user_hi IS NOT OLD.dm_user_hi
BEGIN
  SELECT RAISE(ABORT, 'channel_meta: identity is immutable');
END`,
  // 成员：状态按成员各自计（request = 对该成员是待接受的消息请求）。已读与清空游标只前进不后退。
  `CREATE TABLE members (
  user_id TEXT NOT NULL PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('request','accepted')),
  accepted_at TEXT,
  last_read_seq INTEGER NOT NULL DEFAULT 0 CHECK (last_read_seq >= 0),
  read_at TEXT,
  cleared_through_seq INTEGER NOT NULL DEFAULT 0 CHECK (cleared_through_seq >= 0),
  joined_at TEXT NOT NULL,
  CHECK ((status = 'accepted') = (accepted_at IS NOT NULL))
)`,
  `CREATE TRIGGER members_cursors_forward_only BEFORE UPDATE ON members
WHEN NEW.last_read_seq < OLD.last_read_seq OR NEW.cleared_through_seq < OLD.cleared_through_seq
BEGIN
  SELECT RAISE(ABORT, 'members: read and clear cursors only move forward');
END`,
  // 事务性 outbox（ADR-0252 §13）：每次会话变更与这里的行同一 transactionSync 写入，alarm 投递到收件人的收件箱 DO，
  // 成功即删；失败按指数退避改 next_attempt_at。payload 是该收件人那一行会话摘要的全量快照，收件箱按 (会话, version) 幂等。
  `CREATE TABLE fanout_outbox (
  outbox_id INTEGER PRIMARY KEY AUTOINCREMENT,
  recipient_id TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version >= 1),
  payload_json TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (recipient_id, version)
)`,
  `CREATE INDEX fanout_outbox_due ON fanout_outbox (next_attempt_at)`,
];
