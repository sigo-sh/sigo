/**
 * trade_execution 命名空间 v4（SIG-91，ADR-0320 §7）：Routine 交易授权住执行环境。🔒 已发布版本只增不改。
 *
 * - `te_routine_trade_grants`：一行 = 一条 Routine 的「允许自动下单」授权（预算 + 起算时刻）。`routine_id` 是 bot 那边 Routine 的 id（不挂外键，
 *   两边不在同一命名空间）；开 / 调高只在手机会话写，关 / 调低三端都行；bot 删 Routine / 触发器改成 webhook 时调 `revokeRoutineGrant` 删行。
 * - `te_venue_executions` 加 `routine_id` / `auto`：执行账本自带来源列（同 connectors 的做法，SIG-143），Routine 已花额度按它直接查，不再
 *   联 `te_approvals`。`auto = 1` = 策略放行（闸内自动执行、没经人审）的那笔；老行按审批回填。
 */
export const TRADE_EXECUTION_SCHEMA_V4_STATEMENTS: readonly string[] = [
  `CREATE TABLE te_routine_trade_grants (
  routine_id TEXT PRIMARY KEY,
  budget_usd TEXT NOT NULL,
  since TEXT NOT NULL,
  updated_at TEXT NOT NULL
) WITHOUT ROWID`,
  `ALTER TABLE te_venue_executions ADD COLUMN routine_id TEXT`,
  `ALTER TABLE te_venue_executions ADD COLUMN auto INTEGER NOT NULL DEFAULT 0 CHECK (auto IN (0, 1))`,
  `UPDATE te_venue_executions SET
     routine_id = (SELECT a.routine_id FROM te_approvals a WHERE a.approval_id = te_venue_executions.approval_id),
     auto = COALESCE((SELECT a.decided_by = 'policy' FROM te_approvals a WHERE a.approval_id = te_venue_executions.approval_id), 0)`,
  `CREATE INDEX te_venue_executions_routine_auto ON te_venue_executions (routine_id, submitted_at) WHERE routine_id IS NOT NULL AND auto = 1`,
];
