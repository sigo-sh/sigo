// SocialInbox DO SQLite schema 版本 5（ADR-0252 §14 / §18，SIGLA-2144）：会话行带上「最后一条是图片」。
// 纯图片消息没有正文，列表预览不能是空白；旧行的默认 0 与缺失字段同理。
// 🔒 只增不改（ADR-0188 §2.7）：已发布版本一个字都不许动，apps/server 的 doMigrations 快照闸守。

export const INBOX_SCHEMA_V5_STATEMENTS: readonly string[] = [
  `ALTER TABLE inbox_entries ADD COLUMN last_message_has_image INTEGER NOT NULL DEFAULT 0 CHECK (last_message_has_image IN (0,1))`,
];
