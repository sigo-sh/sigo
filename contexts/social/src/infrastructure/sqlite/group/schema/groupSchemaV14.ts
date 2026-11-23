// SocialGroup DO SQLite schema 版本 14（ADR-0278 §5 §8、ADR-0282 §4，SIGLA-2305）：群内处置的落库面。
//  * `group_messages.held_at`：标待审的时刻（审核状态列 v5 就有了；读路径按它折叠）；
//  * `group_bans.banned_by` / `reason_code`：封禁是谁、按什么原因下的（处置流程与审计归本票）；
//  * `group_governance_audit`：谁、对谁、做了什么、原因、期限；删消息 / 标待审时存被处置消息的快照（正文、卡片、
//    提及、链接、附件元数据），供申诉复核（ADR-0282 §4，保留 1 年）；
//  * `group_member_notices`：被处置者本人的通知（原因类别、期限、申诉入口），群视图按用户现读。
// 🔒 只增不改（ADR-0188 §2.7）：已发布版本一个字都不许动，apps/server 的 doMigrations 快照闸守。

export const GROUP_SCHEMA_V14_STATEMENTS: readonly string[] = [
  `ALTER TABLE group_messages ADD COLUMN held_at TEXT`,
  `ALTER TABLE group_bans ADD COLUMN banned_by TEXT`,
  `ALTER TABLE group_bans ADD COLUMN reason_code TEXT`,
  `CREATE TABLE group_governance_audit (
  audit_id TEXT NOT NULL PRIMARY KEY,
  action TEXT NOT NULL CHECK (action IN (
    'message_remove','message_hold','message_release','member_timeout','member_kick','member_ban','member_unban','slow_mode'
  )),
  actor_id TEXT NOT NULL,
  actor_kind TEXT NOT NULL CHECK (actor_kind IN ('member','operator','system')),
  actor_role TEXT CHECK (actor_role IS NULL OR actor_role IN ('owner','admin','moderator','member')),
  target_user_id TEXT,
  channel_id TEXT,
  seq INTEGER,
  message_id TEXT,
  reason TEXT NOT NULL,
  detail TEXT,
  expires_at TEXT,
  message_snapshot_json TEXT,
  created_at TEXT NOT NULL
)`,
  `CREATE INDEX group_governance_audit_recent ON group_governance_audit (created_at)`,
  `CREATE INDEX group_governance_audit_target ON group_governance_audit (target_user_id, created_at)`,
  `CREATE TABLE group_member_notices (
  notice_id TEXT NOT NULL PRIMARY KEY,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN (
    'message_removed','message_held','timeout','kick','ban','social_suspended'
  )),
  reason TEXT NOT NULL,
  expires_at TEXT,
  appealable INTEGER NOT NULL DEFAULT 1 CHECK (appealable IN (0,1)),
  channel_id TEXT,
  seq INTEGER,
  created_at TEXT NOT NULL
)`,
  `CREATE INDEX group_member_notices_user ON group_member_notices (user_id, created_at)`,
];
