/* eslint-disable no-restricted-syntax -- DDL 里的中文是 SQL 注释，不是用户可见文案（ADR-0059 管的是 UI 文案）。 */
/**
 * trade_execution 命名空间 v2（SIG-88，ADR-0320 §3 / §5）：本 context 拆进自己的 Worker（`apps/execution` 的 `ExecutionOwner` DO），
 * 审批结算权威、写审计、来源 claims 快照与 DO 节拍标记随之落在本命名空间。bot 侧的 `bot_approvals` 只剩投影。🔒 已发布版本只增不改。
 *
 * - `te_approvals`：`venue_write` 审批（ADR-0321 的生命周期）。`routine_id` = 来源 Run 所属 Routine（自动下单预算按它现算已花）；
 *   `version` 每次迁移加一，随 `approval.changed` 外发，投影方按它去重、只前进。
 * - `te_audit_events`：写管线与交易策略的只追加审计（ADR-0218 §8）。
 * - `te_run_claims`：调用方申报的来源 Run「收紧类事实」快照（ADR-0320 §2），批准 / 执行时按 Run 读回。
 * - `te_marks`：DO 节拍要记住的几个时刻 / 计数（委托巡检时刻、strategy 报来的实盘部署数）。
 */
export const TRADE_EXECUTION_SCHEMA_V2_STATEMENTS: readonly string[] = [
  `CREATE TABLE te_approvals (
  approval_id TEXT PRIMARY KEY,
  bot_id TEXT,
  routine_id TEXT,
  source_deployment_id TEXT,
  kind TEXT NOT NULL CHECK (kind = 'venue_write'),
  action TEXT NOT NULL,
  intent_hash TEXT NOT NULL,
  intent_json TEXT NOT NULL CHECK (json_valid(intent_json)),
  preview_json TEXT CHECK (preview_json IS NULL OR json_valid(preview_json)),
  source_run_id TEXT,
  source_tool_call_id TEXT NOT NULL,
  reason_codes_json TEXT NOT NULL CHECK (json_valid(reason_codes_json) AND json_type(reason_codes_json) = 'array'),
  taint_sources_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(taint_sources_json) AND json_type(taint_sources_json) = 'array'),
  skills_in_context_json TEXT NOT NULL DEFAULT '[]'
  CHECK (json_valid(skills_in_context_json) AND json_type(skills_in_context_json) = 'array'),
  deadline INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'executed', 'failed', 'denied', 'expired')),
  result_json TEXT CHECK (result_json IS NULL OR json_valid(result_json)),
  decided_by TEXT CHECK (decided_by IN ('mobile', 'web', 'desktop', 'telegram', 'policy')),
  version INTEGER NOT NULL DEFAULT 0 CHECK (version >= 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  resolved_at TEXT,
  CHECK ((resolved_at IS NULL) = (status IN ('pending', 'approved'))),
  CHECK (bot_id IS NOT NULL OR source_deployment_id IS NOT NULL)
)`,
  `CREATE UNIQUE INDEX te_approvals_one_pending_intent ON te_approvals (bot_id, intent_hash) WHERE status = 'pending' AND bot_id IS NOT NULL`,
  `CREATE UNIQUE INDEX te_approvals_strategy_write ON te_approvals (source_deployment_id, source_tool_call_id)
   WHERE source_deployment_id IS NOT NULL`,
  `CREATE INDEX te_approvals_open ON te_approvals (status, deadline) WHERE status IN ('pending', 'approved')`,
  `CREATE INDEX te_approvals_routine_policy ON te_approvals (routine_id) WHERE decided_by = 'policy'`,
  `CREATE TABLE te_audit_events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  bot_id TEXT,
  approval_id TEXT,
  stage TEXT NOT NULL,
  detail_json TEXT NOT NULL CHECK (json_valid(detail_json)),
  at TEXT NOT NULL
)`,
  `CREATE INDEX te_audit_events_approval ON te_audit_events (approval_id, seq)`,
  `CREATE TABLE te_run_claims (
  run_id TEXT PRIMARY KEY,
  claims_json TEXT NOT NULL CHECK (json_valid(claims_json)),
  updated_at TEXT NOT NULL
) WITHOUT ROWID`,
  `CREATE TABLE te_marks (
  name TEXT PRIMARY KEY,
  value_json TEXT NOT NULL CHECK (json_valid(value_json)),
  updated_at TEXT NOT NULL
) WITHOUT ROWID`,
];
/* eslint-enable no-restricted-syntax -- 与文件头的 disable 成对。 */
