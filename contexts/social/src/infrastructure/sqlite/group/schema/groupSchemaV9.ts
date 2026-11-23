// SocialGroup DO SQLite schema 版本 9（ADR-0280 §4 §6，SIGLA-2298）：自动群落地。
//  * `group_profile.group_key`：自动群的群键（自建群 NULL）；`template_kind` = 引用哪份自动群模板（只记 kind，读时取最新版本）；
//    `template_overrides_json` = 单群覆盖（运营台写入归 SIGLA-2314，预留）；`official` = 官方标识（ADR-0278 §2）。
//  * `group_messages.system_kind`：系统消息的种类（`rules` = 群规，正文按模板引用现取，消息行 body 为 NULL）。
// 🔒 只增不改（ADR-0188 §2.7）：已发布版本一个字都不许动，apps/server 的 doMigrations 快照闸守。

export const GROUP_SCHEMA_V9_STATEMENTS: readonly string[] = [
  `ALTER TABLE group_profile ADD COLUMN group_key TEXT`,
  `ALTER TABLE group_profile ADD COLUMN template_kind TEXT CHECK (template_kind IS NULL OR template_kind IN ('asset','outcome'))`,
  `ALTER TABLE group_profile ADD COLUMN template_overrides_json TEXT`,
  `ALTER TABLE group_profile ADD COLUMN official INTEGER NOT NULL DEFAULT 0 CHECK (official IN (0,1))`,
  `ALTER TABLE group_messages ADD COLUMN system_kind TEXT CHECK (system_kind IS NULL OR system_kind IN ('rules'))`,
];
