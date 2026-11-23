// SocialGroup DO SQLite schema 版本 21（SIGLA-2329，照稿还原的 server 能力补齐）：
//  * `group_profile.description`：群简介（≤ 300 字，自建群 admin 及以上可改；NULL = 没写）；
//  * `group_profile.icon_id`：群图标对象的版本 ID（ULID；R2 key = `group-icons/<groupId>/<iconId>`，NULL = 默认图标）。
//    换图标换 ID，读路径按 ID 永久缓存。
// 🔒 只增不改（ADR-0188 §2.7）：已发布版本一个字都不许动，apps/server 的 doMigrations 快照闸守。

export const GROUP_SCHEMA_V21_STATEMENTS: readonly string[] = [
  `ALTER TABLE group_profile ADD COLUMN description TEXT CHECK (description IS NULL OR length(description) BETWEEN 1 AND 300)`,
  `ALTER TABLE group_profile ADD COLUMN icon_id TEXT`,
];
