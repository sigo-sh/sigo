// SocialGroup DO SQLite schema 版本 17（ADR-0278 §6 §9，SIGLA-2308）：频道增删改与解散。
//  * `group_channels.deleted_at`：频道软删（默认频道不可删）；删掉的频道不再出现在群视图 / 领票 / 读路径，
//    历史消息与 R2 归档段随群一起到期删除，不在这里逐条抹除。
// 🔒 只增不改（ADR-0188 §2.7）：已发布版本一个字都不许动，apps/server 的 doMigrations 快照闸守。

export const GROUP_SCHEMA_V17_STATEMENTS: readonly string[] = [
  `ALTER TABLE group_channels ADD COLUMN deleted_at TEXT`,
  `CREATE INDEX group_channels_active ON group_channels (position, channel_id) WHERE deleted_at IS NULL`,
];
