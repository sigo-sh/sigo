// SocialGroup DO SQLite schema 版本 22（SIGLA-2331，群页防突袭 staff 横幅照稿）：
//  * `group_profile.raid_auto_joins_minute` / `raid_auto_joins_prior_hour`：自动开启防突袭那一刻的加入速率快照
//    （最近 1 分钟 / 前 1 小时人数），横幅据此写「N 人加入，约常速 X 倍」。手动开启 / 关闭时置 NULL（= 不是自动开的）。
// 🔒 只增不改（ADR-0188 §2.7）：已发布版本一个字都不许动，apps/server 的 doMigrations 快照闸守。

export const GROUP_SCHEMA_V22_STATEMENTS: readonly string[] = [
  `ALTER TABLE group_profile ADD COLUMN raid_auto_joins_minute INTEGER CHECK (raid_auto_joins_minute IS NULL OR raid_auto_joins_minute >= 0)`,
  `ALTER TABLE group_profile ADD COLUMN raid_auto_joins_prior_hour INTEGER CHECK (raid_auto_joins_prior_hour IS NULL OR raid_auto_joins_prior_hour >= 0)`,
];
