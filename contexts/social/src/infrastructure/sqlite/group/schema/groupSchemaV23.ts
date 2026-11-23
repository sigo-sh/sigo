// SocialGroup DO SQLite schema 版本 23（SIGLA-2334）：解除禁言（Unmute）进处置闭集。
//  * `group_governance_audit` 动作闭集加 `member_untimeout`（staff 手动提前解除禁言；申诉成立的撤销仍记 `member_unban`）。
// 🔒 只增不改（ADR-0188 §2.7）：已发布版本一个字都不许动，apps/server 的 doMigrations 快照闸守。

export const GROUP_SCHEMA_V23_STATEMENTS: readonly string[] = [
  `CREATE TABLE group_governance_audit_next (
  audit_id TEXT NOT NULL PRIMARY KEY,
  action TEXT NOT NULL CHECK (action IN (
    'message_remove','message_hold','message_release','member_timeout','member_untimeout','member_kick','member_ban','member_unban','slow_mode',
    'group_flag','group_ban','group_unban','group_config','group_merge','group_moderator'
  )),
  actor_id TEXT NOT NULL,
  actor_kind TEXT NOT NULL CHECK (actor_kind IN ('member','operator','system')),
  actor_role TEXT CHECK (actor_role IS NULL OR actor_role IN ('owner','admin','moderator','member')),
  operator_id TEXT,
  via TEXT CHECK (via IS NULL OR via IN ('console','persona')),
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
  `INSERT INTO group_governance_audit_next
    (audit_id, action, actor_id, actor_kind, actor_role, operator_id, via, target_user_id,
     channel_id, seq, message_id, reason, detail, expires_at, message_snapshot_json, created_at)
   SELECT audit_id, action, actor_id, actor_kind, actor_role, operator_id, via, target_user_id,
     channel_id, seq, message_id, reason, detail, expires_at, message_snapshot_json, created_at
   FROM group_governance_audit`,
  `DROP TABLE group_governance_audit`,
  `ALTER TABLE group_governance_audit_next RENAME TO group_governance_audit`,
  `CREATE INDEX group_governance_audit_recent ON group_governance_audit (created_at)`,
  `CREATE INDEX group_governance_audit_target ON group_governance_audit (target_user_id, created_at)`,
  `CREATE INDEX group_governance_audit_operator ON group_governance_audit (operator_id, created_at)
   WHERE operator_id IS NOT NULL`,
];
