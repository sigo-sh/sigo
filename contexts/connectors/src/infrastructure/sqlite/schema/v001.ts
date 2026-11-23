/* eslint-disable no-restricted-syntax -- DDL 里的中文是 SQL 注释，不是用户可见文案（ADR-0059 管的是 UI 文案）。 */
/**
 * connectors 命名空间 v1（SIG-143，ADR-0327 §4）：连接 / 授予 / 密钥 / 草稿、对外写执行账本、connector 调用出处账、MCP（DCR 注册、自加 server 与 tool、
 * OAuth 暂存）、Drive 文件与 Picker 会话。表 / 索引一律 `conn_` 前缀；由 bot 命名空间 v7 删掉的 `bot_*` 旧表迁来（无存量用户，不搬数据），内置 HL 连接行在此重新种入。
 * 与核心的外键（`bot_bots`）改为应用层约束：删 bot 的联动由 `ConnectionRepository.removeBot` 做（同事务清授予、执行账本与调用账）。
 * 对外写执行账本新增 `auto` / `source_run_id` / `tainted`：当日自动写与污染下每 Run 上限的计数不再 JOIN 核心的审批表。
 * 🔒 已发布版本只增不改。
 */
export const CONNECTORS_SCHEMA_V1_STATEMENTS: readonly string[] = [
  `CREATE TABLE conn_connections (
  connection_id TEXT PRIMARY KEY,
  connector_id TEXT NOT NULL,
  alias TEXT NOT NULL CHECK (length(alias) BETWEEN 1 AND 32 AND alias NOT GLOB '*[^a-z0-9-]*'),
  external_account TEXT,
  status TEXT NOT NULL CHECK (status IN ('active', 'needs_reauth', 'disconnected')),
  created_at TEXT NOT NULL, external_subject TEXT, scopes_json TEXT NOT NULL DEFAULT '[]', reauth_notified_at TEXT,
  UNIQUE (connector_id, alias)
)`,
  `CREATE TABLE conn_connection_grants (
  connection_id TEXT NOT NULL REFERENCES conn_connections(connection_id) ON DELETE CASCADE,
  bot_id TEXT NOT NULL,
  level TEXT NOT NULL CHECK (level IN ('read', 'write')),
  updated_at TEXT NOT NULL, write_mode TEXT NOT NULL DEFAULT 'ask'
   CHECK (write_mode IN ('ask', 'auto_own')),
  PRIMARY KEY (connection_id, bot_id)
)`,
  `CREATE INDEX conn_connection_grants_bot ON conn_connection_grants (bot_id)`,
  `CREATE UNIQUE INDEX conn_connections_external_subject ON conn_connections (connector_id, external_subject)
   WHERE external_subject IS NOT NULL`,
  `CREATE TABLE conn_connection_secrets (
  connection_id TEXT PRIMARY KEY REFERENCES conn_connections(connection_id) ON DELETE CASCADE,
  generation INTEGER NOT NULL CHECK (generation >= 1),
  secret_ciphertext BLOB NOT NULL,
  secret_nonce BLOB NOT NULL,
  dek_wrapped BLOB NOT NULL,
  kek_version INTEGER NOT NULL,
  expires_at TEXT,
  updated_at TEXT NOT NULL
)`,
  `CREATE TABLE conn_external_write_executions (
  approval_id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL,
  connection_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'submitted', 'settled', 'unresolved')),
  outcome_json TEXT CHECK (outcome_json IS NULL OR json_valid(outcome_json)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  submitted_at TEXT,
  auto INTEGER NOT NULL DEFAULT 0 CHECK (auto IN (0, 1)),            -- policy 自动放行（当日上限计数；原 JOIN 审批表）
  source_run_id TEXT,                                                -- 来源 Run（污染下自动写的每 Run 上限）
  tainted INTEGER NOT NULL DEFAULT 0 CHECK (tainted IN (0, 1)),      -- 审批落库的污染来源非空
  CHECK ((outcome_json IS NULL) = (status IN ('pending', 'submitted')))
)`,
  `CREATE INDEX conn_external_write_executions_bot ON conn_external_write_executions (bot_id)`,
  `CREATE TABLE conn_connector_tool_calls (
  seq INTEGER PRIMARY KEY,
  tool_call_id TEXT NOT NULL,
  bot_id TEXT NOT NULL,
  connector_id TEXT NOT NULL,
  connection_id TEXT NOT NULL,
  tool TEXT NOT NULL,
  called_at TEXT NOT NULL,
  clear TEXT CHECK (clear IS NULL OR clear IN ('expired', 'disconnected')),
  cleared_at TEXT,
  CHECK (cleared_at IS NULL OR clear IS NOT NULL)
)`,
  `CREATE INDEX conn_connector_tool_calls_called ON conn_connector_tool_calls (connector_id, called_at)`,
  `CREATE INDEX conn_connector_tool_calls_connection ON conn_connector_tool_calls (connection_id)`,
  `CREATE INDEX conn_connector_tool_calls_bot ON conn_connector_tool_calls (bot_id, tool_call_id)`,
  `CREATE INDEX conn_connector_tool_calls_pending ON conn_connector_tool_calls (called_at) WHERE cleared_at IS NULL`,
  `CREATE TABLE conn_mcp_oauth_clients (
  issuer TEXT PRIMARY KEY,
  client_id TEXT NOT NULL CHECK (length(client_id) BETWEEN 1 AND 512),
  registered_at TEXT NOT NULL
)`,
  `CREATE TABLE conn_drive_files (
  connection_id TEXT NOT NULL REFERENCES conn_connections(connection_id) ON DELETE CASCADE,
  file_id TEXT NOT NULL CHECK (length(file_id) BETWEEN 1 AND 200),
  name TEXT NOT NULL CHECK (length(name) <= 400),
  mime_type TEXT NOT NULL CHECK (length(mime_type) <= 200),
  source TEXT NOT NULL CHECK (source IN ('picked', 'created')),
  shared INTEGER NOT NULL CHECK (shared IN (0, 1)),
  added_at TEXT NOT NULL,
  PRIMARY KEY (connection_id, file_id)
)`,
  `CREATE TABLE conn_drive_picker_sessions (
  ticket_hash TEXT PRIMARY KEY,
  connection_id TEXT NOT NULL REFERENCES conn_connections(connection_id) ON DELETE CASCADE,
  client TEXT NOT NULL CHECK (client IN ('web', 'mobile', 'desktop')),
  status TEXT NOT NULL CHECK (status IN ('issued', 'opened', 'done')),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
)`,
  `CREATE TABLE conn_mcp_tools (
  connection_id TEXT NOT NULL REFERENCES conn_mcp_servers(connection_id) ON DELETE CASCADE,
  remote_name TEXT NOT NULL CHECK (length(remote_name) BETWEEN 1 AND 256),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 64),
  position INTEGER NOT NULL,
  description TEXT NOT NULL CHECK (length(description) <= 4096),
  input_schema_json TEXT NOT NULL,
  read_only_hint INTEGER NOT NULL CHECK (read_only_hint IN (0, 1)),
  url_params INTEGER NOT NULL CHECK (url_params IN (0, 1)),
  money_locked INTEGER NOT NULL CHECK (money_locked IN (0, 1)),
  oversized INTEGER NOT NULL CHECK (oversized IN (0, 1)),
  hash TEXT NOT NULL,
  enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
  level TEXT NOT NULL CHECK (level IN ('send', 'own', 'read')),
  CHECK (enabled = 0 OR oversized = 0),
  CHECK (level = 'send' OR money_locked = 0),
  PRIMARY KEY (connection_id, remote_name),
  UNIQUE (connection_id, name)
)`,
  `CREATE TABLE conn_mcp_servers (
  connection_id TEXT PRIMARY KEY REFERENCES conn_connections(connection_id) ON DELETE CASCADE,
  slug TEXT NOT NULL UNIQUE CHECK (length(slug) BETWEEN 1 AND 24),
  origin TEXT NOT NULL CHECK (length(origin) BETWEEN 1 AND 300),
  host TEXT NOT NULL CHECK (length(host) BETWEEN 1 AND 253),
  auth TEXT NOT NULL CHECK (auth IN ('none', 'api_key', 'oauth2')),
  owner_note TEXT NOT NULL DEFAULT '' CHECK (length(owner_note) <= 200),
  status TEXT NOT NULL CHECK (status IN ('active', 'needs_review')),
  snapshot_hash TEXT NOT NULL,
  keep INTEGER NOT NULL DEFAULT 0 CHECK (keep IN (0, 1)),
  changed_notified_at TEXT,
  created_at TEXT NOT NULL,
  auth_origin TEXT CHECK (auth_origin IS NULL OR length(auth_origin) BETWEEN 1 AND 300),
  pending_auth_origin TEXT CHECK (pending_auth_origin IS NULL OR length(pending_auth_origin) BETWEEN 1 AND 300),
  CHECK ((auth = 'oauth2') = (auth_origin IS NOT NULL)),
  CHECK (auth = 'oauth2' OR pending_auth_origin IS NULL)
)`,
  `CREATE TABLE conn_mcp_oauth_pending (
  draft_id TEXT PRIMARY KEY REFERENCES conn_connection_drafts(draft_id) ON DELETE CASCADE,
  connection_id TEXT NOT NULL,
  ciphertext BLOB NOT NULL,
  nonce BLOB NOT NULL,
  dek_wrapped BLOB NOT NULL,
  kek_version INTEGER NOT NULL,
  origin TEXT NOT NULL CHECK (length(origin) BETWEEN 1 AND 300),
  host TEXT NOT NULL CHECK (length(host) BETWEEN 1 AND 253),
  created_at TEXT NOT NULL
)`,
  `CREATE TABLE conn_connection_drafts (
  draft_id TEXT PRIMARY KEY,
  connector_id TEXT NOT NULL,
  client TEXT NOT NULL CHECK (client IN ('web', 'mobile', 'desktop')),
  bot_ids_json TEXT NOT NULL,
  nonce_hash TEXT NOT NULL,
  code_verifier TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'confirming', 'active', 'failed')),
  connection_id TEXT,
  reconnected INTEGER NOT NULL DEFAULT 0 CHECK (reconnected IN (0, 1)),
  failure TEXT CHECK (failure IN ('denied', 'error', 'account_mismatch', 'limit', 'account_taken')),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  target_connection_id TEXT,
  return_origin TEXT,
  pending_connection_id TEXT,
  held_ciphertext BLOB,
  held_nonce BLOB,
  held_dek_wrapped BLOB,
  held_kek_version INTEGER,
  held_expires_at TEXT,
  external_subject TEXT,
  external_account TEXT,
  scopes_json TEXT,
  completion_hash TEXT,
  grant_bot_id TEXT
)`,
  `INSERT INTO conn_connections (connection_id, connector_id, alias, external_account, status, created_at)
   VALUES ('hl', 'hl', 'hl', NULL, 'active', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`,
];
/* eslint-enable no-restricted-syntax -- 与文件头的 disable 成对。 */
