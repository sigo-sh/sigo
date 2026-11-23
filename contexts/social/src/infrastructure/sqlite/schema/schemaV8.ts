// SocialDirectConversation DO SQLite schema 版本 8（ADR-0252 §8，SIGLA-2147）：运营撤权镜像与图片对象清扫。
// `members.suspended_at` 是 SOCIAL_DB `social_settings.dm_suspended_at` 的会话内镜像：非空 = 该成员被运营撤销私信权限，
// 发送 / 编辑 / 表情一律拒绝，在线连接在撤权那一刻被断开（Worker 的 D1 判定仍是权威）。
// `media_sweep_meta` 记最近一次孤儿图片清扫时刻，避免每次 alarm 都 list 私有桶。
// 🔒 只增不改（ADR-0188 §2.7）：已发布版本一个字都不许动，apps/server 的 doMigrations 快照闸守。

export const SCHEMA_V8_STATEMENTS: readonly string[] = [
  // 运营撤销私信权限（SOCIAL_DB social_settings.dm_suspended_at 的会话内镜像）；NULL = 正常。
  `ALTER TABLE members ADD COLUMN suspended_at TEXT`,
  // 私有 R2 孤儿对象清扫游标（每小时最多一次）。
  `CREATE TABLE media_sweep_meta (
  id INTEGER NOT NULL PRIMARY KEY CHECK (id = 1),
  last_swept_at TEXT
)`,
  `INSERT INTO media_sweep_meta (id, last_swept_at) VALUES (1, NULL)`,
];
