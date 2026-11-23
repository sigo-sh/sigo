// SocialGroup DO SQLite schema 版本 12（ADR-0282 §1–§3，SIGLA-2302）：群发送规则的状态。
//  * `group_profile.moderation_json`：落地 / 建群时的审核配置快照（模板字段，运营台单群覆盖归 SIGLA-2314）；
//  * `group_channels.slow_mode_seconds`：慢速模式档位（0 / 5 / 10 / 30 / 60 / 300 / 900 / 3600 / 21600）；
//  * `group_members`：信任档快照（24 小时有效）、AutoMod 禁言到期、社交撤权与社区规则同意的镜像；
//  * `group_send_state`：每人每群的令牌桶、重复正文指纹、AutoMod 拒绝计数（只有指纹，不存被拒正文）；
//  * `group_channel_send_state`：慢速模式的「上次成功发言」基线。
// 🔒 只增不改（ADR-0188 §2.7）：已发布版本一个字都不许动，apps/server 的 doMigrations 快照闸守。

export const GROUP_SCHEMA_V12_STATEMENTS: readonly string[] = [
  `ALTER TABLE group_profile ADD COLUMN moderation_json TEXT`,
  `ALTER TABLE group_channels ADD COLUMN slow_mode_seconds INTEGER NOT NULL DEFAULT 0
    CHECK (slow_mode_seconds IN (0,5,10,30,60,300,900,3600,21600))`,
  `ALTER TABLE group_members ADD COLUMN trust_tier TEXT
    CHECK (trust_tier IS NULL OR trust_tier IN ('new','standard','verified'))`,
  `ALTER TABLE group_members ADD COLUMN trust_tier_at TEXT`,
  `ALTER TABLE group_members ADD COLUMN timed_out_until TEXT`,
  `ALTER TABLE group_members ADD COLUMN social_suspended INTEGER NOT NULL DEFAULT 0
    CHECK (social_suspended IN (0,1))`,
  `ALTER TABLE group_members ADD COLUMN terms_accepted INTEGER NOT NULL DEFAULT 0
    CHECK (terms_accepted IN (0,1))`,
  `CREATE TABLE group_send_state (
  user_id TEXT NOT NULL PRIMARY KEY,
  tokens REAL NOT NULL CHECK (tokens >= 0),
  bucket_at INTEGER NOT NULL,
  duplicate_key TEXT,
  duplicate_at INTEGER,
  deny_window_at INTEGER,
  deny_count INTEGER NOT NULL DEFAULT 0 CHECK (deny_count >= 0)
)`,
  `CREATE TABLE group_channel_send_state (
  channel_id TEXT NOT NULL REFERENCES group_channels (channel_id),
  user_id TEXT NOT NULL,
  last_sent_at INTEGER NOT NULL,
  PRIMARY KEY (channel_id, user_id)
)`,
];
