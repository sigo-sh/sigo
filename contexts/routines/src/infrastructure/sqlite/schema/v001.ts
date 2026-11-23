/* eslint-disable no-restricted-syntax -- DDL 里的中文是 SQL 注释，不是用户可见文案（ADR-0059 管的是 UI 文案）。 */
/**
 * routines 命名空间 v1（SIG-144，ADR-0327 §4）：Routine（触发器 / 条件检查状态）、webhook 令牌与来件记录、去重、日量与日提示。表 / 索引一律 `routine_` 前缀；
 * 由 bot 命名空间 v1 里的 `bot_routines` / `bot_condition_states` / `bot_*webhook*` 迁来（无存量用户，bot v1 同步删掉它们，不搬数据）。
 * 与核心的外键（`bot_bots`、`bot_runs`）改为应用层约束：删 bot 的联动由 `RoutineRepository.removeBot` 做（同事务清 Routine 及其条件状态 / webhook 记录），
 * 删 Routine 时 Run 上的 `routine_id` 置空由宿主端口 `detachRoutine` 做。
 * 🔒 已发布版本只增不改。
 */
export const ROUTINES_SCHEMA_V1_STATEMENTS: readonly string[] = [
  `CREATE TABLE routine_routines (
  routine_id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL ,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 40),
  task TEXT NOT NULL CHECK (length(task) <= 2000),   -- 要 bot 去做的事
  trigger_json TEXT NOT NULL,              -- 见下
  model_slot TEXT NOT NULL CHECK (model_slot IN ('chat','check')),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
  next_fire_at TEXT,                       -- 定时触发器的下一次（应用层算，含时区 / DST）
  last_checked_at TEXT,
  last_error TEXT CHECK (last_error IN ('rate_limited','upstream_error')), -- 节拍连续失败原因码，恢复置 NULL
  last_pushed_at TEXT,                     -- 冷却 1 h 判定
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
, check_failures INTEGER NOT NULL DEFAULT 0 CHECK (check_failures >= 0), task_source_run_id TEXT, task_untrusted INTEGER NOT NULL DEFAULT 0 CHECK (task_untrusted IN (0, 1)), desktop_node_id TEXT, skill_refs_json TEXT NOT NULL DEFAULT '[]'
  CHECK (json_valid(skill_refs_json) AND json_type(skill_refs_json) = 'array'), skill_refs_source_run_id TEXT, skill_refs_untrusted INTEGER NOT NULL DEFAULT 0 CHECK (skill_refs_untrusted IN (0, 1)), skill_refs_unavailable_noticed INTEGER NOT NULL DEFAULT 0
  CHECK (skill_refs_unavailable_noticed IN (0, 1)))`,
  `CREATE INDEX routine_routines_bot ON routine_routines(bot_id)`,
  `CREATE TABLE routine_condition_states (
  routine_id TEXT NOT NULL REFERENCES routine_routines(routine_id) ON DELETE CASCADE,
  idx INTEGER NOT NULL,
  armed INTEGER NOT NULL CHECK (armed IN (0,1)),
  baseline_pending INTEGER NOT NULL DEFAULT 1 CHECK (baseline_pending IN (0,1)), -- 恢复 / 唤醒后首检只定基线（SIGLA-1624）
  snapshot_json TEXT,                      -- 上次读数（仓位异动对比用）
  updated_at TEXT NOT NULL,
  PRIMARY KEY (routine_id, idx)
)`,
  `CREATE TABLE routine_webhook_tokens (
  token_hash TEXT PRIMARY KEY CHECK (length(token_hash) = 64),
  routine_id TEXT NOT NULL REFERENCES routine_routines(routine_id) ON DELETE CASCADE,
  key_version INTEGER NOT NULL CHECK (key_version >= 1),
  last4 TEXT NOT NULL CHECK (length(last4) = 4),
  created_at TEXT NOT NULL,
  revoked_at TEXT
)`,
  `CREATE UNIQUE INDEX routine_webhook_tokens_live ON routine_webhook_tokens(routine_id) WHERE revoked_at IS NULL`,
  `CREATE TABLE routine_webhook_deliveries (
  delivery_id TEXT PRIMARY KEY,
  routine_id TEXT NOT NULL REFERENCES routine_routines(routine_id) ON DELETE CASCADE,
  received_at TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('accepted', 'queued', 'duplicate', 'stale', 'inactive', 'too_large',
    'unknown_token', 'busy', 'daily_limit')),
  run_id TEXT,
  content_type TEXT CHECK (content_type IS NULL OR length(content_type) <= 200),
  bytes INTEGER NOT NULL CHECK (bytes >= 0),
  body_sha256 TEXT CHECK (body_sha256 IS NULL OR length(body_sha256) = 64),
  body TEXT NOT NULL,
  dedupe_source TEXT CHECK (dedupe_source IN ('idempotency_key', 'webhook_id', 'signal_id', 'body_sha256')),
  dedupe_key TEXT CHECK (dedupe_key IS NULL OR length(dedupe_key) BETWEEN 1 AND 200),
  source_ip TEXT CHECK (source_ip IS NULL OR length(source_ip) <= 64),
  source_country TEXT CHECK (source_country IS NULL OR length(source_country) <= 8),
  test INTEGER NOT NULL DEFAULT 0 CHECK (test IN (0, 1)),
  CHECK ((outcome IN ('accepted', 'queued', 'duplicate')) = (run_id IS NOT NULL)),
  CHECK ((dedupe_source IS NULL) = (dedupe_key IS NULL)),
  CHECK (outcome = 'too_large' OR body_sha256 IS NOT NULL)
)`,
  `CREATE INDEX routine_webhook_deliveries_by_routine ON routine_webhook_deliveries(routine_id, received_at)`,
  `CREATE TABLE routine_webhook_dedupe (
  routine_id TEXT NOT NULL REFERENCES routine_routines(routine_id) ON DELETE CASCADE,
  dedupe_source TEXT NOT NULL CHECK (dedupe_source IN ('idempotency_key', 'webhook_id', 'signal_id', 'body_sha256')),
  dedupe_key TEXT NOT NULL CHECK (length(dedupe_key) BETWEEN 1 AND 200),
  delivery_id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  PRIMARY KEY (routine_id, dedupe_source, dedupe_key)
)`,
  `CREATE INDEX routine_webhook_dedupe_expiry ON routine_webhook_dedupe(expires_at)`,
  `CREATE TABLE routine_webhook_daily_accepts (
  routine_id TEXT NOT NULL REFERENCES routine_routines(routine_id) ON DELETE CASCADE,
  utc_day TEXT NOT NULL CHECK (length(utc_day) = 10),
  accepted INTEGER NOT NULL CHECK (accepted >= 0),
  PRIMARY KEY (routine_id, utc_day)
)`,
  `CREATE TABLE routine_webhook_day_notices (
  routine_id TEXT NOT NULL REFERENCES routine_routines(routine_id) ON DELETE CASCADE,
  utc_day TEXT NOT NULL CHECK (length(utc_day) = 10),
  kind TEXT NOT NULL CHECK (kind IN ('stale', 'busy', 'daily_limit')),
  noticed_at TEXT NOT NULL,
  PRIMARY KEY (routine_id, utc_day, kind)
)`,
];
/* eslint-enable no-restricted-syntax -- DDL 注释段结束 */
