// SocialGroup DO SQLite schema 版本 20（ADR-0280 §6、ADR-0282 §2、ADR-0283 §5，SIGLA-2314）：运营台自动群配置。
//  * `group_profile.redirect_group_id` / `redirect_name`：合并 A → B 后 A 的群头显示「已迁至 B」并跳转；
//    A 只读（归档）且不再复活——对账把合并源登记标记为 retired，不会推进它的生命周期；
//  * `group_profile.template_overrides_json` 已有（v9 预留），本版起运营台可写；
//  * `group_platform_config`：平台词表 / 链接白名单在群连接时注入，发送路径同步读（零网络 I/O）；
//  * `group_governance_audit` 动作闭集加 `group_config`（模板单群覆盖）/ `group_merge` / `group_moderator`。
// 🔒 只增不改（ADR-0188 §2.7）：已发布版本一个字都不许动，apps/server 的 doMigrations 快照闸守。

export const GROUP_SCHEMA_V20_STATEMENTS: readonly string[] = [
  `ALTER TABLE group_profile ADD COLUMN redirect_group_id TEXT`,
  `ALTER TABLE group_profile ADD COLUMN redirect_name TEXT`,
  `CREATE TABLE group_platform_config (
  id INTEGER NOT NULL PRIMARY KEY CHECK (id = 1),
  blocked_terms_json TEXT NOT NULL,
  link_hosts_json TEXT NOT NULL,
  version INTEGER NOT NULL,
  updated_at TEXT NOT NULL
)`,
  `CREATE TABLE group_governance_audit_next (
  audit_id TEXT NOT NULL PRIMARY KEY,
  action TEXT NOT NULL CHECK (action IN (
    'message_remove','message_hold','message_release','member_timeout','member_kick','member_ban','member_unban','slow_mode',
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
