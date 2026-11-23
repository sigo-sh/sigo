// SocialGroup DO SQLite schema 版本 2（ADR-0281 §5，SIGLA-2290）：频道带「最后一条消息的时刻」。
// 群头（`GET /inbox/group-heads`）要一次给出各频道 lastSeq + lastMessageAt，并在整群维度挑最新一条做预览；
// 没有这一列就得每次扫 group_messages 排序。发消息的同一事务里写它。
// 🔒 只增不改（ADR-0188 §2.7）：已发布版本一个字都不许动，apps/server 的 doMigrations 快照闸守。

export const GROUP_SCHEMA_V2_STATEMENTS: readonly string[] = [
  `ALTER TABLE group_channels ADD COLUMN last_message_at TEXT`,
];
