// SocialInbox DO SQLite schema 版本 4（ADR-0252 §9 / §14，SIGLA-2143）：已读后跨设备撤销通知的合并队列。
// 任一设备读过一个会话 → 记一行待同步；同一用户 30 秒内最多投一条静默同步（尾部合并），投出时整批取走。
// 🔒 只增不改（ADR-0188 §2.7）：已发布版本一个字都不许动，apps/server 的 doMigrations 快照闸守。

export const INBOX_SCHEMA_V4_STATEMENTS: readonly string[] = [
  // 自上次同步以来读过的会话（每会话一行，read_at = 最后一次读的时刻）。
  `CREATE TABLE inbox_read_sync_pending (
  conversation_id TEXT NOT NULL PRIMARY KEY,
  read_at INTEGER NOT NULL
)`,
  // 单行：queued_at = 已排进 Queue、还没被取走的那条同步的排队时刻（null = 没有在途的）；sent_at = 上次取走的时刻。
  `CREATE TABLE inbox_read_sync_meta (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  queued_at INTEGER,
  sent_at INTEGER
)`,
  `INSERT INTO inbox_read_sync_meta (id, queued_at, sent_at) VALUES (1, NULL, NULL)`,
];
