// SocialInbox DO SQLite schema 版本 8（ADR-0281 §2 §6，SIGLA-2307）：群邀请条目与私密群 `all` 摘要。
//  * `inbox_group_entries.state = invited`：别人邀请我进群、还在 Requests 分区等接受；接受后回到 active。
//    邀请行不计未读、不进角标、不推送（ADR-0281 §2 与消息请求同口径）。
//  * `inbox_group_digests`：每个群最近一条摘要（「N 条新消息 + 预览」），供 Queue 到点回查与桌面通知；
//    只保留每个群最新一条，已读游标前进后自然不再推。
// 🔒 只增不改（ADR-0188 §2.7）：已发布版本一个字都不许动，apps/server 的 doMigrations 快照闸守。

export const INBOX_SCHEMA_V8_STATEMENTS: readonly string[] = [
  `ALTER TABLE inbox_group_entries ADD COLUMN state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active','invited'))`,
  `ALTER TABLE inbox_group_entries ADD COLUMN invited_at TEXT`,
  `ALTER TABLE inbox_group_entries ADD COLUMN invited_by TEXT`,
  `ALTER TABLE inbox_group_entries ADD COLUMN invite_expires_at TEXT`,
  `ALTER TABLE inbox_group_entries ADD COLUMN invitation_id TEXT`,
  `CREATE TABLE inbox_group_digests (
  group_id TEXT NOT NULL PRIMARY KEY REFERENCES inbox_group_entries (group_id) ON DELETE CASCADE,
  message_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  seq INTEGER NOT NULL CHECK (seq >= 1),
  message_count INTEGER NOT NULL CHECK (message_count >= 1),
  preview TEXT,
  at TEXT NOT NULL,
  received_at INTEGER NOT NULL
)`,
  `CREATE INDEX inbox_group_digests_received ON inbox_group_digests (received_at)`,
];
