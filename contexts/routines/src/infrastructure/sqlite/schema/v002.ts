/* eslint-disable no-restricted-syntax -- DDL 里的中文是 SQL 注释，不是用户可见文案（ADR-0059 管的是 UI 文案）。 */
/**
 * v002 = v001 重建、仅去掉 skill 引用四列（ADR-0307：已发布版本只增不改，故不回改 v001）。
 *
 * routines 命名空间 v2（SIG-268，ADR-0370）：Routine 不再结构化引用 skill，删掉 `routine_routines` 的
 * `skill_refs_json` / `skill_refs_source_run_id` / `skill_refs_untrusted` / `skill_refs_unavailable_noticed` 四列。
 *
 * SQLite 不能删被 CHECK 引用的列，也不能在迁移事务里关外键，故整组重建：先建 `_v2` 表（子表的外键指向 `_v2`）并拷数据，
 * 再删旧的子表与父表（旧的 ON DELETE CASCADE 只波及旧表），最后把 `_v2` 改回原名（SQLite 会把子表外键的引用一并改回）。
 * 无存量 skill 引用：旧列的数据直接丢弃；Routine 本体、条件状态、webhook 记录与去重 / 日量都照原样保留。🔒 已发布版本只增不改。
 */
export const ROUTINES_SCHEMA_V2_STATEMENTS: readonly string[] = [
  `CREATE TABLE routine_routines_v2 (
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
  updated_at TEXT NOT NULL,
  check_failures INTEGER NOT NULL DEFAULT 0 CHECK (check_failures >= 0),
  task_source_run_id TEXT,
  task_untrusted INTEGER NOT NULL DEFAULT 0 CHECK (task_untrusted IN (0, 1)),
  desktop_node_id TEXT
)`,
  `INSERT INTO routine_routines_v2 (routine_id, bot_id, name, task, trigger_json, model_slot, enabled,
     next_fire_at, last_checked_at, last_error, last_pushed_at, created_at, updated_at, check_failures,
     task_source_run_id, task_untrusted, desktop_node_id)
   SELECT routine_id, bot_id, name, task, trigger_json, model_slot, enabled,
     next_fire_at, last_checked_at, last_error, last_pushed_at, created_at, updated_at, check_failures,
     task_source_run_id, task_untrusted, desktop_node_id
   FROM routine_routines ORDER BY rowid`,
  `CREATE TABLE routine_condition_states_v2 (
  routine_id TEXT NOT NULL REFERENCES routine_routines_v2(routine_id) ON DELETE CASCADE,
  idx INTEGER NOT NULL,
  armed INTEGER NOT NULL CHECK (armed IN (0,1)),
  baseline_pending INTEGER NOT NULL DEFAULT 1 CHECK (baseline_pending IN (0,1)), -- 恢复 / 唤醒后首检只定基线（SIGLA-1624）
  snapshot_json TEXT,                      -- 上次读数（仓位异动对比用）
  updated_at TEXT NOT NULL,
  PRIMARY KEY (routine_id, idx)
)`,
  `INSERT INTO routine_condition_states_v2 (routine_id, idx, armed, baseline_pending, snapshot_json, updated_at)
   SELECT routine_id, idx, armed, baseline_pending, snapshot_json, updated_at FROM routine_condition_states`,
  `CREATE TABLE routine_webhook_tokens_v2 (
  token_hash TEXT PRIMARY KEY CHECK (length(token_hash) = 64),
  routine_id TEXT NOT NULL REFERENCES routine_routines_v2(routine_id) ON DELETE CASCADE,
  key_version INTEGER NOT NULL CHECK (key_version >= 1),
  last4 TEXT NOT NULL CHECK (length(last4) = 4),
  created_at TEXT NOT NULL,
  revoked_at TEXT
)`,
  `INSERT INTO routine_webhook_tokens_v2 (token_hash, routine_id, key_version, last4, created_at, revoked_at)
   SELECT token_hash, routine_id, key_version, last4, created_at, revoked_at FROM routine_webhook_tokens`,
  `CREATE TABLE routine_webhook_deliveries_v2 (
  delivery_id TEXT PRIMARY KEY,
  routine_id TEXT NOT NULL REFERENCES routine_routines_v2(routine_id) ON DELETE CASCADE,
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
  `INSERT INTO routine_webhook_deliveries_v2 (delivery_id, routine_id, received_at, outcome, run_id, content_type,
     bytes, body_sha256, body, dedupe_source, dedupe_key, source_ip, source_country, test)
   SELECT delivery_id, routine_id, received_at, outcome, run_id, content_type,
     bytes, body_sha256, body, dedupe_source, dedupe_key, source_ip, source_country, test
   FROM routine_webhook_deliveries`,
  `CREATE TABLE routine_webhook_dedupe_v2 (
  routine_id TEXT NOT NULL REFERENCES routine_routines_v2(routine_id) ON DELETE CASCADE,
  dedupe_source TEXT NOT NULL CHECK (dedupe_source IN ('idempotency_key', 'webhook_id', 'signal_id', 'body_sha256')),
  dedupe_key TEXT NOT NULL CHECK (length(dedupe_key) BETWEEN 1 AND 200),
  delivery_id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  PRIMARY KEY (routine_id, dedupe_source, dedupe_key)
)`,
  `INSERT INTO routine_webhook_dedupe_v2 (routine_id, dedupe_source, dedupe_key, delivery_id, run_id, expires_at)
   SELECT routine_id, dedupe_source, dedupe_key, delivery_id, run_id, expires_at FROM routine_webhook_dedupe`,
  `CREATE TABLE routine_webhook_daily_accepts_v2 (
  routine_id TEXT NOT NULL REFERENCES routine_routines_v2(routine_id) ON DELETE CASCADE,
  utc_day TEXT NOT NULL CHECK (length(utc_day) = 10),
  accepted INTEGER NOT NULL CHECK (accepted >= 0),
  PRIMARY KEY (routine_id, utc_day)
)`,
  `INSERT INTO routine_webhook_daily_accepts_v2 (routine_id, utc_day, accepted)
   SELECT routine_id, utc_day, accepted FROM routine_webhook_daily_accepts`,
  `CREATE TABLE routine_webhook_day_notices_v2 (
  routine_id TEXT NOT NULL REFERENCES routine_routines_v2(routine_id) ON DELETE CASCADE,
  utc_day TEXT NOT NULL CHECK (length(utc_day) = 10),
  kind TEXT NOT NULL CHECK (kind IN ('stale', 'busy', 'daily_limit')),
  noticed_at TEXT NOT NULL,
  PRIMARY KEY (routine_id, utc_day, kind)
)`,
  `INSERT INTO routine_webhook_day_notices_v2 (routine_id, utc_day, kind, noticed_at)
   SELECT routine_id, utc_day, kind, noticed_at FROM routine_webhook_day_notices`,
  // 旧子表先删（外键指向旧父表），再删旧父表：随后的改回原名不会撞旧引用。
  `DROP TABLE routine_condition_states`,
  `DROP TABLE routine_webhook_tokens`,
  `DROP TABLE routine_webhook_deliveries`,
  `DROP TABLE routine_webhook_dedupe`,
  `DROP TABLE routine_webhook_daily_accepts`,
  `DROP TABLE routine_webhook_day_notices`,
  `DROP INDEX routine_routines_bot`,
  `DROP TABLE routine_routines`,
  `ALTER TABLE routine_routines_v2 RENAME TO routine_routines`,
  `ALTER TABLE routine_condition_states_v2 RENAME TO routine_condition_states`,
  `ALTER TABLE routine_webhook_tokens_v2 RENAME TO routine_webhook_tokens`,
  `ALTER TABLE routine_webhook_deliveries_v2 RENAME TO routine_webhook_deliveries`,
  `ALTER TABLE routine_webhook_dedupe_v2 RENAME TO routine_webhook_dedupe`,
  `ALTER TABLE routine_webhook_daily_accepts_v2 RENAME TO routine_webhook_daily_accepts`,
  `ALTER TABLE routine_webhook_day_notices_v2 RENAME TO routine_webhook_day_notices`,
  `CREATE INDEX routine_routines_bot ON routine_routines(bot_id)`,
  `CREATE UNIQUE INDEX routine_webhook_tokens_live ON routine_webhook_tokens(routine_id) WHERE revoked_at IS NULL`,
  `CREATE INDEX routine_webhook_deliveries_by_routine ON routine_webhook_deliveries(routine_id, received_at)`,
  `CREATE INDEX routine_webhook_dedupe_expiry ON routine_webhook_dedupe(expires_at)`,
];
/* eslint-enable no-restricted-syntax -- DDL 注释段结束 */
