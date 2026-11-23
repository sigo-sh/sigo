// SocialGroup DO SQLite schema 版本 13（ADR-0282 §2，SIGLA-2303）：内容与防突袭规则的状态。
//  * `group_messages.links_json`：服务端抽取的外链 entity（起止 + 规范化 URL）；客户端只按它渲染可点。
//  * `group_messages.system_notice_kind`：新的系统提示种类（raid）；v9 的 system_kind CHECK 只认 rules。
//  * `group_link_hosts`：群白名单的追加项（平台白名单在代码里；追加时已挡平台黑名单）。
//  * `group_blocked_terms`：群屏蔽词（字面 + `*`，≤ 500 条，写路径校验）。
//  * `group_profile.raid_mode_*`：防突袭的开启时刻与到期时刻（自动 / moderator 手动）。
//  * `group_members.joined_at` 索引：按加入速率判防突袭（只数最近 1 小时，不扫全群）。
// 🔒 只增不改（ADR-0188 §2.7）：已发布版本一个字都不许动，apps/server 的 doMigrations 快照闸守。

export const GROUP_SCHEMA_V13_STATEMENTS: readonly string[] = [
  `ALTER TABLE group_messages ADD COLUMN links_json TEXT`,
  // `system_kind` 的 CHECK 在 v9 就钉成只认 'rules'（改 CHECK 要重建整张消息表与 6 个触发器）；
  // 新的系统提示种类走这一列，读路径按 `system_kind ?? system_notice_kind` 合成。
  `ALTER TABLE group_messages ADD COLUMN system_notice_kind TEXT
    CHECK (system_notice_kind IS NULL OR system_notice_kind IN ('raid'))`,
  `ALTER TABLE group_profile ADD COLUMN raid_mode_started_at TEXT`,
  `ALTER TABLE group_profile ADD COLUMN raid_mode_until TEXT`,
  `CREATE TABLE group_link_hosts (
  host TEXT NOT NULL PRIMARY KEY CHECK (length(host) BETWEEN 1 AND 253),
  created_at TEXT NOT NULL
)`,
  `CREATE TABLE group_blocked_terms (
  term TEXT NOT NULL PRIMARY KEY CHECK (length(term) BETWEEN 1 AND 200),
  created_at TEXT NOT NULL
)`,
  `CREATE INDEX group_members_joined_at ON group_members (joined_at)`,
];
