// SocialDirectConversation DO SQLite schema 版本 10（ADR-0283 §5，SIGLA-2345）：社交撤权的到期时刻进会话内镜像。
// `members.suspended_until` 是 SOCIAL_DB `social_settings.social_suspended_until` 的镜像；NULL = 无期限。
// 判定按时刻惰性比较（`socialSuspensionActive`），到期即恢复可写，不需要作业去清 `suspended_at`。
// 🔒 只增不改（ADR-0188 §2.7）：已发布版本一个字都不许动，apps/server 的 doMigrations 快照闸守。

export const SCHEMA_V10_STATEMENTS: readonly string[] = [
  `ALTER TABLE members ADD COLUMN suspended_until TEXT`,
];
