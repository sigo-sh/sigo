/**
 * trade_execution 命名空间 v3（SIG-90，ADR-0320 §6）：实盘部署名册 + 审批种类 `live_deployment`。🔒 已发布版本只增不改。
 *
 * - `te_live_deployments`：实盘部署名册。一行 = 所有者在手机上批过（或在手机会话里亲手开）的一次「开实盘」授权，`grant_id` 即批它的那张
 *   `live_deployment` 审批的 id（App 直开时是执行环境另发的 id）。`granted` 时还没有 `deployment_id`；strategy 首笔写带着 `grant_id` 来，
 *   绑上部署 id 转 `live`；停止 / 启动失败 / 撤销 / 10 分钟没绑转 `retired`。闸（`strategy_deployment` 来源）只认名册里 `live` 的部署。
 * - `te_approvals.kind` 的 CHECK 放宽到 `venue_write` / `live_deployment`：SQLite 不能改 CHECK，整表重建（先拷再换名，索引随之重建）。
 */
export const TRADE_EXECUTION_SCHEMA_V3_STATEMENTS: readonly string[] = [
  `CREATE TABLE te_live_deployments (
  grant_id TEXT PRIMARY KEY,
  deployment_id TEXT UNIQUE,
  network TEXT NOT NULL CHECK (network IN ('mainnet', 'testnet')),
  coin TEXT NOT NULL,
  script_version TEXT,
  status TEXT NOT NULL CHECK (status IN ('granted', 'live', 'retired')),
  granted_at TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  bound_at TEXT,
  retired_at TEXT,
  retire_reason TEXT CHECK (retire_reason IN ('expired', 'stopped', 'start_failed', 'revoked')),
  CHECK (status != 'granted' OR (deployment_id IS NULL AND retired_at IS NULL)),
  CHECK (status != 'live' OR (deployment_id IS NOT NULL AND bound_at IS NOT NULL AND retired_at IS NULL)),
  CHECK ((status = 'retired') = (retired_at IS NOT NULL AND retire_reason IS NOT NULL))
)`,
  `CREATE INDEX te_live_deployments_open ON te_live_deployments (status) WHERE status != 'retired'`,
  `ALTER TABLE te_approvals RENAME TO te_approvals_v2`,
  `DROP INDEX te_approvals_one_pending_intent`,
  `DROP INDEX te_approvals_strategy_write`,
  `DROP INDEX te_approvals_open`,
  `DROP INDEX te_approvals_routine_policy`,
  `CREATE TABLE te_approvals (
  approval_id TEXT PRIMARY KEY,
  bot_id TEXT,
  routine_id TEXT,
  source_deployment_id TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('venue_write', 'live_deployment')),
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
  `INSERT INTO te_approvals (approval_id, bot_id, routine_id, source_deployment_id, kind, action, intent_hash, intent_json, preview_json,
     source_run_id, source_tool_call_id, reason_codes_json, taint_sources_json, skills_in_context_json, deadline, status, result_json,
     decided_by, version, created_at, updated_at, resolved_at)
   SELECT approval_id, bot_id, routine_id, source_deployment_id, kind, action, intent_hash, intent_json, preview_json,
     source_run_id, source_tool_call_id, reason_codes_json, taint_sources_json, skills_in_context_json, deadline, status, result_json,
     decided_by, version, created_at, updated_at, resolved_at
   FROM te_approvals_v2 ORDER BY rowid`,
  `DROP TABLE te_approvals_v2`,
  `CREATE UNIQUE INDEX te_approvals_one_pending_intent ON te_approvals (bot_id, intent_hash) WHERE status = 'pending' AND bot_id IS NOT NULL`,
  `CREATE UNIQUE INDEX te_approvals_strategy_write ON te_approvals (source_deployment_id, source_tool_call_id)
   WHERE source_deployment_id IS NOT NULL`,
  `CREATE INDEX te_approvals_open ON te_approvals (status, deadline) WHERE status IN ('pending', 'approved')`,
  `CREATE INDEX te_approvals_routine_policy ON te_approvals (routine_id) WHERE decided_by = 'policy'`,
];
