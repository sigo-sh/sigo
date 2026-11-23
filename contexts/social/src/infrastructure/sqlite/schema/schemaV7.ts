// SocialDirectConversation DO SQLite schema 版本 7（ADR-0252 §18，SIGLA-2144）：私信图片。
// 上传先落一张票据（token / 私有 R2 object key / 编码信息 / 过期时刻），客户端把字节 PUT 到 Worker、
// Worker 写 R2 后把票据标完成；发送消息时用票据换 `message_attachments`，票据一次性。
// 对象 key 只住服务端，客户端读模型只看到位置与尺寸。
// 🔒 只增不改（ADR-0188 §2.7）：已发布版本一个字都不许动，apps/server 的 doMigrations 快照闸守。

export const SCHEMA_V7_STATEMENTS: readonly string[] = [
  `CREATE TABLE dm_media_uploads (
  token TEXT NOT NULL PRIMARY KEY,
  user_id TEXT NOT NULL,
  object_key TEXT NOT NULL UNIQUE,
  mime TEXT NOT NULL CHECK (mime IN ('image/jpeg','image/png','image/webp')),
  size INTEGER NOT NULL CHECK (size >= 0),
  width INTEGER CHECK (width IS NULL OR (width > 0 AND width <= 10000)),
  height INTEGER CHECK (height IS NULL OR (height > 0 AND height <= 10000)),
  created_at TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  completed_at TEXT,
  message_seq INTEGER REFERENCES messages (seq)
)`,
  `CREATE INDEX dm_media_uploads_expiry ON dm_media_uploads (expires_at)`,
  // 一张上传票据只能被一条消息用掉；消息行永久保留，票据随消息行一起不可复用。
  `CREATE TRIGGER dm_media_uploads_once BEFORE UPDATE OF message_seq ON dm_media_uploads
WHEN OLD.message_seq IS NOT NULL AND NEW.message_seq IS NOT OLD.message_seq
BEGIN
  SELECT RAISE(ABORT, 'dm_media_uploads: an upload can be attached once');
END`,
  // 一条消息最多 4 张（domain 常量同值；库层兜底）。
  `CREATE TRIGGER message_attachments_max_four BEFORE INSERT ON message_attachments
WHEN (SELECT COUNT(*) FROM message_attachments WHERE seq = NEW.seq) >= 4
BEGIN
  SELECT RAISE(ABORT, 'message_attachments: at most four per message');
END`,
];
