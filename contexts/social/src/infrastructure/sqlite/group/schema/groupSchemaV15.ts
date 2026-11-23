// SocialGroup DO SQLite schema 版本 15（ADR-0282 §5，SIGLA-2306）：群消息举报的收票面。
//  * `group_message_reports`：谁举报过哪条（幂等键），并记下举报当时的信任档——新成员举报照收，但不计入自动待审；
//  * `group_report_counters`：每人每天 20 次举报的群内配额（UTC 日）。
// 举报的正文 / 图片快照随 outbox 写 SOCIAL_DB `content_reports`，这里只留收票与阈值判定所需的行。
// 🔒 只增不改（ADR-0188 §2.7）：已发布版本一个字都不许动，apps/server 的 doMigrations 快照闸守。

export const GROUP_SCHEMA_V15_STATEMENTS: readonly string[] = [
  `CREATE TABLE group_message_reports (
  message_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  reporter_id TEXT NOT NULL,
  report_id TEXT NOT NULL,
  trust_tier TEXT NOT NULL CHECK (trust_tier IN ('new','standard','verified')),
  created_at TEXT NOT NULL,
  PRIMARY KEY (message_id, reporter_id)
)`,
  `CREATE INDEX group_message_reports_by_message ON group_message_reports (message_id)`,
  `CREATE TABLE group_report_counters (
  reporter_id TEXT NOT NULL,
  day TEXT NOT NULL,
  count INTEGER NOT NULL CHECK (count >= 0),
  PRIMARY KEY (reporter_id, day)
)`,
];
