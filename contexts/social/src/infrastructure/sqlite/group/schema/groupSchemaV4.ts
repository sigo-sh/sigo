// SocialGroup DO SQLite schema 版本 4（SIGLA-2293）：结构化提及与提及 outbox。
// 提及 entity 随消息行存一份 JSON（壳按区间高亮）；@ 与回复按人经 outbox 送到被提及者的收件箱 DO（ADR-0279 §1：
// 群 DO 的消息不按成员扇出，只有提及按人写）。outbox 每（收件人, 消息）一行，与发送同一事务写入，alarm 投递、成功删行、失败退避。
// 🔒 只增不改（ADR-0188 §2.7）：已发布版本一个字都不许动，apps/server 的 doMigrations 快照闸守。

export const GROUP_SCHEMA_V4_STATEMENTS: readonly string[] = [
  // NULL = 没有提及（存量消息与绝大多数新消息）。
  `ALTER TABLE group_messages ADD COLUMN mentions_json TEXT`,
  `CREATE TABLE mention_outbox (
  recipient_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at INTEGER NOT NULL,
  PRIMARY KEY (recipient_id, message_id)
)`,
  `CREATE INDEX mention_outbox_due ON mention_outbox (next_attempt_at)`,
];
