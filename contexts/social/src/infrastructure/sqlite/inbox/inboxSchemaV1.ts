// SocialInbox DO SQLite schema 版本 1（ADR-0252 §14 / §23，SIGLA-2134）：每用户一个的会话列表投影。
// 权威仍是各会话 DO；这里的行都可由会话 DO 重建。每个元素恰一条语句。
// 🔒 只增不改（ADR-0188 §2.7）：已发布版本一个字都不许动，apps/server 的 doMigrations 快照闸守。

export const INBOX_SCHEMA_V1_STATEMENTS: readonly string[] = [
  `CREATE TABLE schema_migrations (
  version INTEGER PRIMARY KEY,
  applied_at TEXT NOT NULL
)`,
  // 每会话一行。version = 产出这行的会话 DO 变更版本（幂等：只收更大的）；unread_count 是缓存，
  // 记下它基于哪个已读位置（read_seq）算出。folder：primary / requests / spam（ADR-0252 §17）。
  `CREATE TABLE inbox_entries (
  conversation_id TEXT NOT NULL PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('dm','group')),
  peer_id TEXT,
  version INTEGER NOT NULL CHECK (version >= 1),
  last_seq INTEGER NOT NULL CHECK (last_seq >= 0),
  last_message_id TEXT,
  last_sender_id TEXT,
  preview TEXT CHECK (preview IS NULL OR length(preview) <= 120),
  last_message_at TEXT,
  read_seq INTEGER NOT NULL DEFAULT 0 CHECK (read_seq >= 0),
  unread_count INTEGER NOT NULL DEFAULT 0 CHECK (unread_count >= 0),
  folder TEXT NOT NULL CHECK (folder IN ('primary','requests','spam')),
  pinned_at TEXT,
  muted_until TEXT,
  hidden_at TEXT,
  rev INTEGER NOT NULL CHECK (rev >= 1)
)`,
  `CREATE INDEX inbox_entries_recent ON inbox_entries (last_message_at DESC)`,
  // 按用户有序事件日志：客户端带 rev 游标续传；超出保留（7 天或 1000 条）即删，游标早于保留下界的客户端全量重建。
  // entry_json = 该会话行变更后的全量快照（客户端按会话 ID 替换）。
  `CREATE TABLE inbox_log (
  rev INTEGER PRIMARY KEY CHECK (rev >= 1),
  conversation_id TEXT NOT NULL,
  entry_json TEXT NOT NULL,
  at INTEGER NOT NULL
)`,
  `CREATE INDEX inbox_log_at ON inbox_log (at)`,
  // 单行日志头：last_rev = 最后一条事件的 rev（新事件 = last_rev + 1）；rev ≤ pruned_through_rev 的事件已删，
  // 游标早于它的客户端只能拿全量快照。
  `CREATE TABLE inbox_meta (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  last_rev INTEGER NOT NULL DEFAULT 0 CHECK (last_rev >= 0),
  pruned_through_rev INTEGER NOT NULL DEFAULT 0 CHECK (pruned_through_rev >= 0 AND pruned_through_rev <= last_rev)
)`,
  `INSERT INTO inbox_meta (id, last_rev, pruned_through_rev) VALUES (1, 0, 0)`,
  `CREATE TRIGGER inbox_meta_forward_only BEFORE UPDATE ON inbox_meta
WHEN NEW.last_rev < OLD.last_rev OR NEW.pruned_through_rev < OLD.pruned_through_rev
BEGIN
  SELECT RAISE(ABORT, 'inbox_meta only moves forward');
END`,
  // 日计数（请求额度、收发计数；UTC 日）。
  `CREATE TABLE daily_counters (
  day TEXT NOT NULL,
  counter TEXT NOT NULL,
  value INTEGER NOT NULL DEFAULT 0 CHECK (value >= 0),
  PRIMARY KEY (day, counter)
)`,
];
