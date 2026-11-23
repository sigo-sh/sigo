// SocialInbox DO SQLite schema 版本 7（ADR-0281 §3 §6，SIGLA-2293）：群提及与限时静音。
// 提及由群 DO 经 outbox 逐条送来（被 @ / 被回复），按 (群, 消息) 幂等，保留 30 天：@ 数 = 该频道游标之后的条数，
// 「跳到下一条 @」按 seq 找；推送到点回查也读它。被提及者屏蔽了发送者的提及根本不落库（不计数、不推送）。
// 🔒 只增不改（ADR-0188 §2.7）：已发布版本一个字都不许动，apps/server 的 doMigrations 快照闸守。

export const INBOX_SCHEMA_V7_STATEMENTS: readonly string[] = [
  // 限时静音到期时刻（null = 没静音）：到期前推送与角标按 none。
  `ALTER TABLE inbox_group_entries ADD COLUMN muted_until TEXT`,
  `CREATE TABLE inbox_group_mentions (
  group_id TEXT NOT NULL REFERENCES inbox_group_entries (group_id) ON DELETE CASCADE,
  message_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  seq INTEGER NOT NULL CHECK (seq >= 1),
  sender_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('mention','reply')),
  preview TEXT,
  at TEXT NOT NULL,
  received_at INTEGER NOT NULL,
  PRIMARY KEY (group_id, message_id)
)`,
  `CREATE INDEX inbox_group_mentions_position ON inbox_group_mentions (group_id, channel_id, seq)`,
  `CREATE INDEX inbox_group_mentions_received ON inbox_group_mentions (received_at)`,
];
