// SocialGroup DO SQLite schema 版本 18（ADR-0283 §6 §7，SIGLA-2312）：运营账号在群内以运营身份出场。
//  * `group_governance_audit.operator_id`：运营人员的目录 ID（`ops_operators.operator_id`），审计按人可追；
//  * `group_governance_audit.via`：经哪个面——运营台（console）或运营账号（persona）。
// 群 DO 不存运营人员目录：每次写操作由 Worker / 扇出分片按 userId 现查后把 operatorId 传进来（ADR-0279 §3）。
// 🔒 只增不改（ADR-0188 §2.7）：已发布版本一个字都不许动，apps/server 的 doMigrations 快照闸守。

export const GROUP_SCHEMA_V18_STATEMENTS: readonly string[] = [
  `ALTER TABLE group_governance_audit ADD COLUMN operator_id TEXT`,
  `ALTER TABLE group_governance_audit ADD COLUMN via TEXT CHECK (via IS NULL OR via IN ('console','persona'))`,
  `CREATE INDEX group_governance_audit_operator ON group_governance_audit (operator_id, created_at)
   WHERE operator_id IS NOT NULL`,
];
