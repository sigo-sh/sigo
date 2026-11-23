// SocialDirectConversation DO SQLite schema 版本 12（SIG-249，ADR-0365 §6）：私信消息的正文 entity（mention / cashtag / link）。
// 存的是已校验的 JSON 数组（UTF-16 区间，形状同 `@sigla/chat-kernel` 的 `Entity`）；NULL = 存量消息，投影时按正文现算外链。
// 🔒 只增不改（ADR-0188 §2.7）：已发布版本一个字都不许动，apps/server 的 doMigrations 快照闸守。

export const SCHEMA_V12_STATEMENTS: readonly string[] = [
  `ALTER TABLE messages ADD COLUMN entities_json TEXT`,
];
