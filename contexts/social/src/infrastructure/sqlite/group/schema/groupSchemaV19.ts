// SocialGroup DO SQLite schema 版本 19（ADR-0278 §2 §9、ADR-0282 §7、ADR-0283 §5 §7，SIGLA-2313）：运营台群标识与取缔。
//  * `group_profile.scam` / `impersonation`：运营主管挂的群标识（官方标识见 v9 的 `official`）。三者互斥由用例判定，
//    列上只做 0/1 闭集；
//  * `group_profile.banned_at` / `banned_reason` / `banned_by`：取缔（平台级）与 owner 主动解散区分开——
//    取缔同时把 `archived_at` 写成取缔时刻（群只读、退出发现），撤销取缔时只恢复被取缔的群；
//    自建群归档满 30 天由保留期作业删除（`USER_GROUP_RETENTION_MS`）；
//  * `group_governance_audit` 重建：动作闭集加上 `group_flag` / `group_ban` / `group_unban`（SQLite 无法改 CHECK），
//    保留 v18 的 `operator_id` / `via` 与既有行。
// 🔒 只增不改（ADR-0188 §2.7）：已发布版本一个字都不许动，apps/server 的 doMigrations 快照闸守。

export const GROUP_SCHEMA_V19_STATEMENTS: readonly string[] = [
  `ALTER TABLE group_profile ADD COLUMN scam INTEGER NOT NULL DEFAULT 0 CHECK (scam IN (0,1))`,
  `ALTER TABLE group_profile ADD COLUMN impersonation INTEGER NOT NULL DEFAULT 0 CHECK (impersonation IN (0,1))`,
  `ALTER TABLE group_profile ADD COLUMN banned_at TEXT`,
  `ALTER TABLE group_profile ADD COLUMN banned_reason TEXT`,
  `ALTER TABLE group_profile ADD COLUMN banned_by TEXT`,
  `CREATE TABLE group_governance_audit_next (
  audit_id TEXT NOT NULL PRIMARY KEY,
  action TEXT NOT NULL CHECK (action IN (
    'message_remove','message_hold','message_release','member_timeout','member_kick','member_ban','member_unban','slow_mode',
    'group_flag','group_ban','group_unban'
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
