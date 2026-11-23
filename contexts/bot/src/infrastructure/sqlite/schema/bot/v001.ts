/* eslint-disable no-restricted-syntax -- DDL 里的中文是 SQL 注释（沿用原各版建表语句），不是用户可见文案（ADR-0059 管的是 UI 文案）。 */
/**
 * bot 命名空间 v1（SIG-137，ADR-0327 §4）：原所有者 DO 单序列 v1–v81 的终态压成一版（无存量用户，不留旧版本链）；SIG-92 把后来的 v2–v9（冷归档表、搬出的交易 / 云电脑 / 模型 / skill / connector 表、Routine 交易授权列）再压回这一版，bot 命名空间此后从 v1 起。
 * 表 / 索引一律 `bot_` 前缀（runner 装配期断言）；`outbox` 表归 `@sigla/durable-work` 的 `outbox` 命名空间，不在这里。
 * 列注释沿用原各版建表语句；后加的列在表尾。🔒 已发布版本只增不改：改 schema 追加 v002。
 */
export const BOT_SCHEMA_V1_STATEMENTS: readonly string[] = [
  `CREATE TABLE bot_owner (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  user_id TEXT NOT NULL,
  master_address TEXT NOT NULL,            -- 读 HL 用；users 一地址一用户、不可换绑
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','stopped','dormant')),
  status_changed_at TEXT NOT NULL,
  last_connected_at TEXT,                  -- 休眠判定（SIGLA-1624）
  purge_at TEXT,                           -- 非活跃起 +180 天；回到 active 置 NULL
  created_at TEXT NOT NULL
)`,
  `CREATE TABLE bot_bots (
  bot_id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 32),
  instructions TEXT NOT NULL CHECK (length(instructions) <= 4000),
  template_key TEXT CHECK (template_key IN ('morning_brief','risk_watch','trade_review')),
  template_version INTEGER,                -- 实例化时的模板版本，仅溯源，不回写
  session_name TEXT NOT NULL UNIQUE,       -- Think session 名；线程本体在 cf_agents_session_*
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  avatar_shape TEXT NOT NULL DEFAULT 'coin' CHECK (avatar_shape IN ('coin','candles','bull','bear','diamond','rocket','bolt','shield','bell','hourglass','pie','trend','whale','goldbar','coins')),
  notifications_muted INTEGER NOT NULL DEFAULT 0 CHECK (notifications_muted IN (0,1)),
  last_message_at TEXT,
  last_message_preview TEXT CHECK (length(last_message_preview) BETWEEN 1 AND 140),
  last_assistant_message_at TEXT,
  last_read_at TEXT,
  avatar_color TEXT NOT NULL DEFAULT 'blue' CHECK (avatar_color IN ('red','orange','amber','green','teal','cyan','blue','indigo','violet','fuchsia','pink','slate'))
)`,
  `CREATE TABLE bot_run_tool_calls (
  run_id TEXT NOT NULL REFERENCES bot_runs(run_id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  tool TEXT NOT NULL,
  ok INTEGER NOT NULL CHECK (ok IN (0,1)),
  error_code TEXT,
  duration_ms INTEGER NOT NULL,
  hl_weight INTEGER NOT NULL DEFAULT 0,
  source_urls_json TEXT,
  PRIMARY KEY (run_id, seq)
)`,
  `CREATE TABLE bot_quota_counters (
  day TEXT NOT NULL,                       -- UTC YYYY-MM-DD
  kind TEXT NOT NULL CHECK (kind IN ('search','push')),
  count INTEGER NOT NULL,
  PRIMARY KEY (day, kind)
)`,
  `CREATE TABLE bot_ws_tickets (
  ticket_hash TEXT PRIMARY KEY,            -- SHA-256，原文只回给客户端
  bot_id TEXT NOT NULL,
  expires_at TEXT NOT NULL,                 -- ≤ 60 s；消费即删
  session_id TEXT
)`,
  `CREATE TABLE bot_loaded_tools (
  bot_id TEXT NOT NULL REFERENCES bot_bots(bot_id) ON DELETE CASCADE,
  tool TEXT NOT NULL,
  loaded_at TEXT NOT NULL, last_used_at TEXT,
  PRIMARY KEY (bot_id, tool)
)`,
  `CREATE TABLE bot_audit_events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  bot_id TEXT REFERENCES bot_bots(bot_id) ON DELETE CASCADE,
  approval_id TEXT,
  stage TEXT NOT NULL,
  detail_json TEXT NOT NULL CHECK (json_valid(detail_json)),
  at TEXT NOT NULL
)`,
  `CREATE INDEX bot_audit_events_bot ON bot_audit_events (bot_id, seq)`,
  `CREATE TABLE bot_thread_heads (
  bot_id TEXT PRIMARY KEY REFERENCES bot_bots(bot_id) ON DELETE CASCADE,
  version INTEGER NOT NULL CHECK (version >= 0),
  reset_version INTEGER NOT NULL DEFAULT 0 CHECK (reset_version >= 0 AND reset_version <= version)
) WITHOUT ROWID`,
  `CREATE TABLE bot_thread_versions (
  bot_id TEXT NOT NULL REFERENCES bot_bots(bot_id) ON DELETE CASCADE,
  message_id TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version > 0), created_at TEXT,
  PRIMARY KEY (bot_id, message_id)
) WITHOUT ROWID`,
  `CREATE INDEX bot_thread_versions_bot_version ON bot_thread_versions (bot_id, version)`,
  `CREATE TABLE bot_allowance_buckets (
  bucket_id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('daily','starter')),
  amount_usd TEXT NOT NULL,
  used_usd TEXT NOT NULL DEFAULT '0',
  starts_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  source_ref TEXT,
  created_at TEXT NOT NULL,
  CHECK (starts_at < expires_at)
) WITHOUT ROWID`,
  `CREATE INDEX bot_allowance_buckets_expires ON bot_allowance_buckets (expires_at)`,
  `CREATE TABLE bot_allowance_claims (
  kind TEXT PRIMARY KEY CHECK (kind IN ('starter','starter_deposit_bonus')),
  request_id TEXT NOT NULL,
  grant_id TEXT,
  expires_at TEXT,
  next_attempt_at TEXT,
  updated_at TEXT NOT NULL,
  CHECK ((grant_id IS NULL) = (expires_at IS NULL)),
  CHECK ((grant_id IS NULL) <> (next_attempt_at IS NULL))
) WITHOUT ROWID`,
  `CREATE TABLE bot_routine_allowance_days (
  day TEXT PRIMARY KEY,                    -- UTC YYYY-MM-DD
  spent_usd TEXT NOT NULL,
  paused_notified_at TEXT,
  updated_at TEXT NOT NULL
) WITHOUT ROWID`,
  `CREATE TABLE bot_entitlement_snapshot (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  plan_key TEXT NOT NULL,
  access_until TEXT,
  version INTEGER NOT NULL CHECK (version >= 0),
  features_json TEXT NOT NULL,
  recorded_at TEXT NOT NULL
)`,
  `CREATE TABLE bot_context_budget (
  bot_id TEXT PRIMARY KEY REFERENCES bot_bots(bot_id) ON DELETE CASCADE,
  anchor_prompt_tokens INTEGER CHECK (anchor_prompt_tokens IS NULL OR anchor_prompt_tokens > 0),
  anchor_estimate_tokens INTEGER CHECK (anchor_estimate_tokens IS NULL OR anchor_estimate_tokens >= 0),
  anchor_provider TEXT,
  anchor_model_id TEXT,
  anchor_run_id TEXT,
  anchor_at TEXT,
  overflow_at TEXT, compaction_failures INTEGER NOT NULL DEFAULT 0
  CHECK (compaction_failures >= 0),
  CHECK (
    (anchor_prompt_tokens IS NULL AND anchor_estimate_tokens IS NULL AND anchor_provider IS NULL
      AND anchor_model_id IS NULL AND anchor_run_id IS NULL AND anchor_at IS NULL)
    OR (anchor_prompt_tokens IS NOT NULL AND anchor_estimate_tokens IS NOT NULL AND anchor_provider IS NOT NULL
      AND anchor_model_id IS NOT NULL AND anchor_run_id IS NOT NULL AND anchor_at IS NOT NULL)
  )
)`,
  `CREATE TABLE bot_compaction_calls (
  call_id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL REFERENCES bot_bots(bot_id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  model_access TEXT NOT NULL CHECK (model_access IN ('hosted', 'byok')),
  provider TEXT NOT NULL,
  model_id TEXT NOT NULL,
  input_tokens INTEGER NOT NULL CHECK (input_tokens >= 0),
  output_tokens INTEGER NOT NULL CHECK (output_tokens >= 0),
  cached_tokens INTEGER NOT NULL CHECK (cached_tokens >= 0),
  cost_estimate_usd TEXT
)`,
  `CREATE INDEX bot_compaction_calls_created ON bot_compaction_calls (created_at)`,
  `CREATE TABLE bot_compactions (
  compaction_id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL REFERENCES bot_bots(bot_id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  cut_message_id TEXT NOT NULL,
  summary TEXT NOT NULL,
  ledger_json TEXT NOT NULL,
  degraded INTEGER NOT NULL CHECK (degraded IN (0, 1)),
  call_id TEXT UNIQUE REFERENCES bot_compaction_calls(call_id) ON DELETE CASCADE
, model_origin TEXT NOT NULL DEFAULT 'custom'
  CHECK (model_origin IN ('preset','custom')), approval_ledger_json TEXT NOT NULL
  DEFAULT '{"receipts":[],"pending":[]}' CHECK (json_valid(approval_ledger_json)), taint_sources_json TEXT NOT NULL DEFAULT '[{"kind":"unattributed","ref":""}]'
  CHECK (json_valid(taint_sources_json) AND json_type(taint_sources_json) = 'array'), used_skills_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(used_skills_json)))`,
  `CREATE INDEX bot_compactions_bot_created ON bot_compactions (bot_id, created_at)`,
  `CREATE TABLE bot_thread_archive (
  bot_id TEXT PRIMARY KEY REFERENCES bot_bots(bot_id) ON DELETE CASCADE,
  archive_leaf_id TEXT,
  generations INTEGER NOT NULL DEFAULT 0 CHECK (generations >= 0),
  archived_rows INTEGER NOT NULL DEFAULT 0 CHECK (archived_rows >= 0),
  custom_origin INTEGER NOT NULL DEFAULT 0 CHECK (custom_origin IN (0, 1)),
  last_archived_at TEXT,
  failures INTEGER NOT NULL DEFAULT 0 CHECK (failures >= 0),
  last_failure_at TEXT,
  last_failure_reason TEXT CHECK (last_failure_reason IN ('duplicate_message_id', 'internal')), taint_sources_json TEXT NOT NULL DEFAULT '[]'
  CHECK (json_valid(taint_sources_json) AND json_type(taint_sources_json) = 'array'),
  CHECK ((archive_leaf_id IS NULL) = (generations = 0)),
  CHECK ((archive_leaf_id IS NULL) = (last_archived_at IS NULL)),
  CHECK ((failures = 0) = (last_failure_at IS NULL)),
  CHECK ((last_failure_at IS NULL) = (last_failure_reason IS NULL))
)`,
  `CREATE TABLE bot_compaction_jobs (
  bot_id TEXT PRIMARY KEY REFERENCES bot_bots(bot_id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  cut_message_id TEXT NOT NULL,
  prepared_json TEXT
)`,
  `CREATE TABLE bot_thread_index (
  rid INTEGER PRIMARY KEY,
  bot_id TEXT NOT NULL REFERENCES bot_bots(bot_id) ON DELETE CASCADE,
  message_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  run_id TEXT,
  recorded_at TEXT NOT NULL,
  content_hash TEXT,
  indexed INTEGER NOT NULL CHECK (indexed IN (0, 1)),
  UNIQUE (bot_id, message_id)
)`,
  `CREATE INDEX bot_thread_index_time ON bot_thread_index (bot_id, recorded_at)`,
  `CREATE INDEX bot_thread_index_run ON bot_thread_index (run_id)`,
  `CREATE VIRTUAL TABLE bot_thread_fts USING fts5(body, content = '', contentless_delete = 1, tokenize = 'unicode61')`,
  `CREATE TRIGGER bot_thread_index_purge AFTER DELETE ON bot_thread_index WHEN old.indexed = 1
BEGIN
  DELETE FROM bot_thread_fts WHERE rowid BETWEEN old.rid * 16 AND old.rid * 16 + 15;
END`,
  `CREATE TABLE bot_run_labels (
  run_id TEXT NOT NULL,
  bot_id TEXT NOT NULL REFERENCES bot_bots(bot_id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('coin', 'oid')),
  value TEXT NOT NULL COLLATE NOCASE,
  PRIMARY KEY (run_id, kind, value)
) WITHOUT ROWID`,
  `CREATE INDEX bot_run_labels_lookup ON bot_run_labels (bot_id, kind, value)`,
  `CREATE TABLE bot_thread_index_backfill (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  completed_at TEXT NOT NULL
)`,
  `CREATE TABLE bot_profile_entries (
  entry_id TEXT PRIMARY KEY,
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 280),
  source TEXT NOT NULL CHECK (source IN ('user', 'bot_confirmed', 'bot_auto')),
  source_bot_id TEXT,
  source_run_id TEXT,
  source_message_id TEXT,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  superseded_by TEXT,
  inactive_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (source <> 'user' OR (source_bot_id IS NULL AND source_run_id IS NULL AND source_message_id IS NULL)),
  CHECK (superseded_by IS NULL OR inactive_at IS NOT NULL)
)`,
  `CREATE INDEX bot_profile_entries_active ON bot_profile_entries (updated_at) WHERE inactive_at IS NULL`,
  `CREATE INDEX bot_profile_entries_inactive ON bot_profile_entries (inactive_at) WHERE inactive_at IS NOT NULL`,
  `CREATE INDEX bot_profile_entries_superseded ON bot_profile_entries (superseded_by) WHERE superseded_by IS NOT NULL`,
  `CREATE TABLE bot_runs (
  run_id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL REFERENCES bot_bots(bot_id) ON DELETE CASCADE,
  source TEXT NOT NULL CHECK (source IN ('user','routine','desktop_command')),
  routine_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('running','succeeded','failed','cancelled')),
  failure_reason TEXT CHECK (failure_reason IN ('invalid_key','out_of_credit','allowance_exhausted','rate_limited','plan_limit_reached','model_error','tool_budget_exceeded','timeout','cancelled','internal')),
  started_at TEXT NOT NULL,
  finished_at TEXT,
  model_slot TEXT NOT NULL CHECK (model_slot IN ('chat','check')),
  provider TEXT NOT NULL,
  model_id TEXT NOT NULL,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cached_tokens INTEGER NOT NULL DEFAULT 0,
  cost_estimate_usd TEXT,                  -- 十进制字符串，标「约」
  plan_allowance_usd TEXT,                 -- 十进制字符串（美元）：占订阅套餐额度，NULL = 不在套餐上
  tool_call_count INTEGER NOT NULL DEFAULT 0,
  search_count INTEGER NOT NULL DEFAULT 0,
  read_untrusted INTEGER NOT NULL DEFAULT 0 CHECK (read_untrusted IN (0,1)),
  hits_json TEXT,                          -- 结构化 hits[]，仅 routine 条件命中
  first_message_id TEXT,
  last_message_id TEXT,
  operation_id TEXT,
  model_access TEXT NOT NULL DEFAULT 'byok'
  CHECK (model_access IN ('hosted','byok')),
  model_origin TEXT NOT NULL DEFAULT 'custom'
  CHECK (model_origin IN ('preset','custom')),
  max_call_input_tokens INTEGER NOT NULL DEFAULT 0
  CHECK (max_call_input_tokens >= 0),
  context_start_tokens INTEGER
  CHECK (context_start_tokens IS NULL OR context_start_tokens >= 0),
  custom_context INTEGER NOT NULL DEFAULT 1
  CHECK (custom_context IN (0,1) AND (model_origin = 'preset' OR custom_context = 1)), taint_sources_json TEXT NOT NULL DEFAULT '[{"kind":"unattributed","ref":""}]'
  CHECK (json_valid(taint_sources_json) AND json_type(taint_sources_json) = 'array' AND (read_untrusted = 0 OR taint_sources_json <> '[]')), delivery_json TEXT, loaded_skills_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(loaded_skills_json)), entry TEXT NOT NULL DEFAULT 'app' CHECK (entry IN ('app', 'telegram')),
  CHECK (source = 'routine' OR routine_id IS NULL)  -- routine 删除后置 NULL，Run 保留
)`,
  `CREATE INDEX bot_runs_bot_time ON bot_runs(bot_id, started_at)`,
  `CREATE INDEX bot_runs_routine_time ON bot_runs(routine_id, started_at)`,
  `CREATE INDEX bot_runs_time ON bot_runs(started_at)`,
  `CREATE UNIQUE INDEX bot_runs_bot_operation ON bot_runs(bot_id, operation_id)`,
  `CREATE INDEX bot_runs_bot_last_message ON bot_runs(bot_id, last_message_id)`,
  `CREATE INDEX bot_runs_bot_first_message ON bot_runs(bot_id, first_message_id)`,
  `CREATE TABLE bot_channel_identities (
  channel TEXT PRIMARY KEY CHECK (channel IN ('telegram')),
  external_id TEXT NOT NULL CHECK (length(external_id) BETWEEN 1 AND 32),
  created_at TEXT NOT NULL,
  suspended_at TEXT,
  first_message_noticed_at TEXT
)`,
  `CREATE TABLE bot_telegram_topics (
  bot_id TEXT PRIMARY KEY REFERENCES bot_bots(bot_id) ON DELETE CASCADE,
  message_thread_id INTEGER NOT NULL UNIQUE CHECK (message_thread_id > 0),
  created_at TEXT NOT NULL
)`,
  `CREATE TABLE bot_channel_turns (
  run_id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL REFERENCES bot_bots(bot_id) ON DELETE CASCADE,
  message_id TEXT NOT NULL UNIQUE,
  channel TEXT NOT NULL CHECK (channel IN ('telegram')),
  message_thread_id INTEGER NOT NULL CHECK (message_thread_id > 0),
  created_at TEXT NOT NULL,
  input TEXT NOT NULL DEFAULT 'text' CHECK (input IN ('text', 'voice'))
)`,
  `CREATE INDEX bot_channel_turns_by_bot ON bot_channel_turns (bot_id)`,
  `CREATE TABLE bot_channel_updates (
  channel TEXT NOT NULL CHECK (channel IN ('telegram')),
  update_id INTEGER NOT NULL CHECK (update_id >= 0),
  received_at TEXT NOT NULL,
  PRIMARY KEY (channel, update_id)
)`,
  `CREATE INDEX bot_channel_updates_by_received ON bot_channel_updates (received_at)`,
  `CREATE TABLE bot_approvals (
  approval_id TEXT PRIMARY KEY,
  bot_id TEXT REFERENCES bot_bots(bot_id) ON DELETE CASCADE,
  source_deployment_id TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('venue_write', 'persistent_change', 'computer_effect', 'external_write')),
  action TEXT NOT NULL,
  intent_hash TEXT NOT NULL,
  intent_json TEXT NOT NULL CHECK (json_valid(intent_json)),
  preview_json TEXT CHECK (preview_json IS NULL OR json_valid(preview_json)),
  source_run_id TEXT REFERENCES bot_runs(run_id) ON DELETE SET NULL,
  source_tool_call_id TEXT NOT NULL,
  reason_codes_json TEXT NOT NULL CHECK (json_valid(reason_codes_json) AND json_type(reason_codes_json) = 'array'),
  deadline INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'executed', 'failed', 'denied', 'expired')),
  result_json TEXT CHECK (result_json IS NULL OR json_valid(result_json)),
  decided_by TEXT CHECK (decided_by IN ('mobile', 'web', 'desktop', 'telegram', 'policy')),
  receipt_after_message_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  resolved_at TEXT,
  taint_sources_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(taint_sources_json) AND json_type(taint_sources_json) = 'array'),
  skills_in_context_json TEXT NOT NULL DEFAULT '[]'
  CHECK (json_valid(skills_in_context_json) AND json_type(skills_in_context_json) = 'array'),
  authority TEXT NOT NULL DEFAULT 'bot' CHECK (authority IN ('bot', 'execution')),  -- venue_write 的结算权威在执行环境，bot 只存投影
  version INTEGER NOT NULL DEFAULT 0 CHECK (version >= 0),  -- approval.changed 的 version，去重、只前进
  CHECK ((resolved_at IS NULL) = (status IN ('pending', 'approved'))),
  CHECK (bot_id IS NOT NULL OR source_deployment_id IS NOT NULL)
)`,
  `CREATE UNIQUE INDEX bot_approvals_one_pending_intent ON bot_approvals (bot_id, intent_hash) WHERE status = 'pending'`,
  `CREATE INDEX bot_approvals_bot_resolved ON bot_approvals (bot_id, resolved_at)`,
  `CREATE INDEX bot_approvals_status ON bot_approvals (status)`,
  `CREATE INDEX bot_approvals_bot_receipt_anchor ON bot_approvals (bot_id, receipt_after_message_id)`,
  `CREATE UNIQUE INDEX bot_approvals_strategy_write ON bot_approvals (source_deployment_id, source_tool_call_id)
   WHERE source_deployment_id IS NOT NULL`,
  `CREATE INDEX bot_approvals_execution_open ON bot_approvals (authority, status) WHERE authority = 'execution' AND resolved_at IS NULL`,
  `CREATE TABLE bot_telegram_approval_cards (
  approval_id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL REFERENCES bot_bots(bot_id) ON DELETE CASCADE,
  message_id INTEGER NOT NULL,
  message_thread_id INTEGER,
  tier TEXT NOT NULL CHECK (tier IN ('inline', 'back_to_app', 'to_phone')),
  created_at TEXT NOT NULL
)`,
  `CREATE TABLE bot_archive_messages (
  bot_id TEXT NOT NULL REFERENCES bot_bots(bot_id) ON DELETE CASCADE,
  message_id TEXT NOT NULL,
  generation INTEGER NOT NULL CHECK (generation >= 1),  -- R2 对象 owners/<owner>/bots/<bot>/archive/<generation>.json.gz
  ordinal INTEGER NOT NULL CHECK (ordinal >= 0),        -- 代内根 → 叶的序号
  parent_id TEXT,
  role TEXT NOT NULL,
  recorded_at TEXT NOT NULL,                            -- Think 行的落盘时刻（ISO）
  PRIMARY KEY (bot_id, message_id)
) WITHOUT ROWID`,
  `CREATE UNIQUE INDEX bot_archive_messages_order ON bot_archive_messages (bot_id, generation, ordinal)`,
  `CREATE INDEX bot_archive_messages_time ON bot_archive_messages (bot_id, recorded_at)`,
  `CREATE TABLE bot_archive_purges (
  bot_id TEXT PRIMARY KEY,
  requested_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 1 CHECK (attempts >= 1)
) WITHOUT ROWID`,
];
/* eslint-enable no-restricted-syntax -- 与文件头的 disable 成对。 */
