// SocialGroup DO SQLite schema 版本 5（PRD §E，SIGLA-2294）：群图片——上传票据、消息附件、对象删除 outbox，
// 以及消息审核状态列（ADR-0282 §4：visible | held | removed；处置流程归 SIGLA-2305，这里先立列，读路径据它不下发图片）。
// 上传先落一张票据（token 只发给客户端、对象 key 只住服务端，10 分钟过期），Worker 写 R2 后标完成；发送时票据换成附件行并删除，
// 票据一次性。过期未用的票据与被删消息的对象都进 `media_delete_outbox`，由 alarm 删 R2 对象（失败退避重试）。
// 时间列一律 ISO 8601 UTC TEXT（docs/data/CONVENTIONS.md §3），字符串比较即时间比较。
// 🔒 只增不改（ADR-0188 §2.7）：已发布版本一个字都不许动，apps/server 的 doMigrations 快照闸守。

export const GROUP_SCHEMA_V5_STATEMENTS: readonly string[] = [
  `ALTER TABLE group_messages ADD COLUMN moderation TEXT NOT NULL DEFAULT 'visible' CHECK (moderation IN ('visible','held','removed'))`,
  `CREATE TABLE group_media_uploads (
  token TEXT NOT NULL PRIMARY KEY,
  user_id TEXT NOT NULL,
  channel_id TEXT NOT NULL REFERENCES group_channels (channel_id),
  object_key TEXT NOT NULL UNIQUE,
  mime TEXT NOT NULL CHECK (mime IN ('image/jpeg','image/png','image/webp')),
  size INTEGER NOT NULL CHECK (size >= 0),
  width INTEGER CHECK (width IS NULL OR (width > 0 AND width <= 10000)),
  height INTEGER CHECK (height IS NULL OR (height > 0 AND height <= 10000)),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  completed_at TEXT
)`,
  `CREATE INDEX group_media_uploads_expiry ON group_media_uploads (expires_at)`,
  `CREATE TABLE group_message_attachments (
  channel_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  position INTEGER NOT NULL CHECK (position BETWEEN 0 AND 3),
  object_key TEXT NOT NULL UNIQUE,
  mime TEXT NOT NULL CHECK (mime IN ('image/jpeg','image/png','image/webp')),
  size INTEGER NOT NULL CHECK (size >= 0),
  width INTEGER,
  height INTEGER,
  PRIMARY KEY (channel_id, seq, position),
  FOREIGN KEY (channel_id, seq) REFERENCES group_messages (channel_id, seq)
)`,
  // 对象删除 outbox：每个对象一行，alarm 删 R2 成功即删行、失败退避。
  `CREATE TABLE media_delete_outbox (
  object_key TEXT NOT NULL PRIMARY KEY,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at TEXT NOT NULL
)`,
  `CREATE INDEX media_delete_outbox_due ON media_delete_outbox (next_attempt_at)`,
];
