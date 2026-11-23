// SocialInbox DO SQLite schema 版本 3（ADR-0252 §14 / §23，SIGLA-2139）：最后一条被撤回的标记。
// 撤回后预览正文已清空（会话 DO 的软删），列表需要知道「空预览」是撤回而不是没有消息，据此显示「消息已撤回」。
// 🔒 只增不改（ADR-0188 §2.7）：已发布版本一个字都不许动，apps/server 的 doMigrations 快照闸守。

export const INBOX_SCHEMA_V3_STATEMENTS: readonly string[] = [
  `ALTER TABLE inbox_entries ADD COLUMN last_message_unsent INTEGER NOT NULL DEFAULT 0
CHECK (last_message_unsent IN (0, 1))`,
];
