// SocialGroup DO SQLite schema 版本 1（ADR-0279 §1 / §4 / §5，SIGLA-2289）。每群一个 DO：群资料、成员行、频道目录、
// 本群全部频道的消息与投影 outbox 都在这里，是群的唯一写入权威。每个元素恰一条语句。
// 🔒 只增不改（ADR-0188 §2.7）：已发布版本一个字都不许动，apps/server 的 doMigrations 快照闸守；新变更一律加新版本。
//
// 消息定序由触发器在库层兜底（同私信 schema 的写法）：先 `UPDATE group_channels SET last_seq = last_seq + 1`，
// 再插 `seq = 新 last_seq` 的消息行；顺序错了或漏了 bump，事务整体 ABORT。
// 按人的已读位置 / 通知偏好不在这里（ADR-0279 §1：归收件箱 DO）。

export const GROUP_SCHEMA_V1_STATEMENTS: readonly string[] = [
  `CREATE TABLE schema_migrations (
  version INTEGER PRIMARY KEY,
  applied_at TEXT NOT NULL
)`,
  // 单行群资料。projection_version = 投影时钟：每次要写回 D1 的变更 +1，D1 侧按它幂等。
  // projected_active_at = 最近一次把「最近活跃」写回目录的时刻（每 60 秒至多一次，ADR-0279 §4）。
  `CREATE TABLE group_profile (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  group_id TEXT NOT NULL,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
  origin TEXT NOT NULL CHECK (origin IN ('asset','outcome','user')),
  visibility TEXT NOT NULL CHECK (visibility IN ('public','private')),
  owner_id TEXT,
  member_count INTEGER NOT NULL DEFAULT 0 CHECK (member_count >= 0),
  projection_version INTEGER NOT NULL DEFAULT 0 CHECK (projection_version >= 0),
  last_active_at TEXT NOT NULL,
  projected_active_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  archived_at TEXT,
  CHECK (origin = 'user' OR visibility = 'public'),
  CHECK ((origin = 'user') = (owner_id IS NOT NULL))
)`,
  `CREATE TABLE group_members (
  user_id TEXT NOT NULL PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('owner','admin','moderator','member')),
  joined_at TEXT NOT NULL
)`,
  // 自建群恰好一个用户 owner：「至多一个」库守，「至少一个」由建群与转让的事务保证。
  `CREATE UNIQUE INDEX group_members_one_owner ON group_members (role) WHERE role = 'owner'`,
  `CREATE TABLE group_channels (
  channel_id TEXT NOT NULL PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 40),
  audience TEXT NOT NULL CHECK (audience IN ('members','staff')),
  post_policy TEXT NOT NULL CHECK (post_policy IN ('everyone','staff')),
  is_default INTEGER NOT NULL CHECK (is_default IN (0,1)),
  position INTEGER NOT NULL DEFAULT 0,
  last_seq INTEGER NOT NULL DEFAULT 0 CHECK (last_seq >= 0),
  created_at TEXT NOT NULL,
  CHECK (is_default = 0 OR audience = 'members')
)`,
  `CREATE UNIQUE INDEX group_channels_one_default ON group_channels (is_default) WHERE is_default = 1`,
  `CREATE TRIGGER group_channels_seq_forward_only BEFORE UPDATE ON group_channels
WHEN NEW.last_seq < OLD.last_seq
BEGIN
  SELECT RAISE(ABORT, 'group_channels.last_seq only moves forward');
END`,
  // message_id = 客户端 clientMessageId（ULID 幂等键，群内唯一）；seq 按频道递增、不可变。软删只清正文，行永久保留。
  `CREATE TABLE group_messages (
  channel_id TEXT NOT NULL REFERENCES group_channels (channel_id),
  seq INTEGER NOT NULL CHECK (seq >= 1),
  message_id TEXT NOT NULL UNIQUE,
  sender_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('text','card','system')),
  body TEXT CHECK (body IS NULL OR length(body) BETWEEN 1 AND 4000),
  created_at TEXT NOT NULL,
  edited_at TEXT,
  deleted_at TEXT,
  PRIMARY KEY (channel_id, seq),
  CHECK (kind <> 'text' OR deleted_at IS NOT NULL OR body IS NOT NULL),
  CHECK (deleted_at IS NULL OR body IS NULL)
)`,
  `CREATE TRIGGER group_messages_append_at_head BEFORE INSERT ON group_messages
WHEN NEW.seq IS NOT (SELECT last_seq FROM group_channels WHERE channel_id = NEW.channel_id)
BEGIN
  SELECT RAISE(ABORT, 'group_messages: bump group_channels.last_seq first, then insert seq = last_seq');
END`,
  `CREATE TRIGGER group_messages_identity_immutable BEFORE UPDATE ON group_messages
WHEN NEW.channel_id IS NOT OLD.channel_id
  OR NEW.seq IS NOT OLD.seq
  OR NEW.message_id IS NOT OLD.message_id
  OR NEW.sender_id IS NOT OLD.sender_id
  OR NEW.kind IS NOT OLD.kind
  OR NEW.created_at IS NOT OLD.created_at
BEGIN
  SELECT RAISE(ABORT, 'group_messages: identity columns are immutable');
END`,
  `CREATE TRIGGER group_messages_permanent BEFORE DELETE ON group_messages
BEGIN
  SELECT RAISE(ABORT, 'group_messages are permanent; soft-delete clears the body');
END`,
  // 投影 outbox（ADR-0279 §5）：每个目标（目录行 / 某人的成员关系行）只留最新一版；与变更同一 transactionSync 写入，
  // alarm 投递、成功删行、失败退避。payload 是完整的目标状态，D1 侧按 version 幂等。
  `CREATE TABLE projection_outbox (
  target TEXT NOT NULL PRIMARY KEY,
  payload_json TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version >= 1),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at INTEGER NOT NULL
)`,
  `CREATE INDEX projection_outbox_due ON projection_outbox (next_attempt_at)`,
];
