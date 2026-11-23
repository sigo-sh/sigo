// SocialGroup DO SQLite schema 版本 8（ADR-0279 §7，SIGLA-2297）：群封禁名单。
// 封禁是群页读路径的门：被封禁者领不到票、读不到历史 / 快照，群页只显示「你已被本群封禁」。
// 处置流程（谁能封禁、期限、审计）归 SIGLA-2305；这里只存判定需要的最小事实。
// 🔒 只增不改（ADR-0188 §2.7）：已发布版本一个字都不许动，apps/server 的 doMigrations 快照闸守。

export const GROUP_SCHEMA_V8_STATEMENTS: readonly string[] = [
  `CREATE TABLE group_bans (
  user_id TEXT NOT NULL PRIMARY KEY,
  banned_at TEXT NOT NULL,
  reason TEXT
)`,
];
