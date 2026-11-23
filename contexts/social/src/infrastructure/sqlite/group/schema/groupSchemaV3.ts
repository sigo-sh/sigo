// SocialGroup DO SQLite schema 版本 3（SIGLA-2292）：消息动作——引用回复的 120 字快照、表情、置顶。
// 回复把被回复者与摘要**快照**写进消息行（原消息删后仍知道回的是谁；删态由读路径现查，壳显示「原消息已删除」）。
// 表情与置顶各一张子表：表情按 (频道, 序号, 人, emoji) 唯一（每人每种一次），置顶存消息快照（归档 / 删除后照常）。
// 🔒 只增不改（ADR-0188 §2.7）：已发布版本一个字都不许动，apps/server 的 doMigrations 快照闸守。

export const GROUP_SCHEMA_V3_STATEMENTS: readonly string[] = [
  `ALTER TABLE group_messages ADD COLUMN reply_to_seq INTEGER`,
  `ALTER TABLE group_messages ADD COLUMN reply_sender_id TEXT`,
  `ALTER TABLE group_messages ADD COLUMN reply_preview TEXT`,
  `CREATE TABLE group_message_reactions (
  channel_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  user_id TEXT NOT NULL,
  emoji TEXT NOT NULL CHECK (length(emoji) BETWEEN 1 AND 64),
  created_at TEXT NOT NULL,
  PRIMARY KEY (channel_id, seq, user_id, emoji),
  FOREIGN KEY (channel_id, seq) REFERENCES group_messages (channel_id, seq)
)`,
  `CREATE INDEX group_message_reactions_message ON group_message_reactions (channel_id, seq)`,
  // 置顶表存快照：消息被删 / 群归档后照常显示；seq 指向原消息供「跳转」。
  `CREATE TABLE group_pins (
  channel_id TEXT NOT NULL REFERENCES group_channels (channel_id),
  seq INTEGER NOT NULL CHECK (seq >= 1),
  message_id TEXT NOT NULL,
  sender_id TEXT NOT NULL,
  body TEXT,
  message_created_at TEXT NOT NULL,
  pinned_at TEXT NOT NULL,
  pinned_by TEXT NOT NULL,
  PRIMARY KEY (channel_id, seq)
)`,
];
