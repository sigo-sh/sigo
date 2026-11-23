// SocialGroup DO SQLite schema 版本 11（ADR-0284 §5，SIGLA-2301）：群目录的「近 24 小时消息数」。
// 群 DO 在写入消息的同一事务里按小时桶 +1，并清掉 25 小时前的桶；目录投影（每 60 秒至多一次）把 24 小时内的
// 桶求和写回 D1 `group_directory.messages_24h`。持久化而不是纯内存：DO 重启后排序信号不能归零。
// 🔒 只增不改（ADR-0188 §2.7）：已发布版本一个字都不许动，apps/server 的 doMigrations 快照闸守。

export const GROUP_SCHEMA_V11_STATEMENTS: readonly string[] = [
  `CREATE TABLE group_message_activity (
  hour_bucket INTEGER NOT NULL PRIMARY KEY CHECK (hour_bucket >= 0),
  message_count INTEGER NOT NULL CHECK (message_count >= 1)
)`,
];
