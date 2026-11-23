/* eslint-disable no-restricted-syntax -- DDL 里的中文是 SQL 注释，不是用户可见文案（ADR-0059 管的是 UI 文案）。 */
/**
 * trade_execution 命名空间 v1（SIG-87，ADR-0320 §3 / ADR-0327 §4）：委托授权（key 密文 + 所有者 DEK + pending removal 巡检）、
 * 交易策略与 kill switch、执行账本。表 / 索引一律 `te_` 前缀；与 bot 命名空间同住所有者 DO，互不引用外键。
 * 无存量用户，从 v1 起（bot 侧旧表由 bot v3 删除）。🔒 已发布版本只增不改。
 */
export const TRADE_EXECUTION_SCHEMA_V1_STATEMENTS: readonly string[] = [
  `CREATE TABLE te_delegation_dek (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  dek_wrapped BLOB NOT NULL,
  kek_version INTEGER NOT NULL,
  created_at TEXT NOT NULL
)`,
  `CREATE TABLE te_delegations (
  delegation_id TEXT PRIMARY KEY,
  venue TEXT NOT NULL,
  network TEXT NOT NULL CHECK (network IN ('mainnet', 'testnet')),
  principal TEXT NOT NULL,
  delegate_address TEXT NOT NULL UNIQUE,
  scope TEXT NOT NULL,
  valid_until INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('requested', 'submitted', 'active', 'revoking', 'revoked', 'expired')),
  end_reason TEXT CHECK (end_reason IN ('request_expired', 'submit_rejected', 'validity_ended', 'rotated', 'revoked')),
  key_ciphertext BLOB,
  key_nonce BLOB,
  request_json TEXT,
  request_attestation TEXT,
  request_expires_at INTEGER,
  submission_json TEXT,
  submit_attempts INTEGER NOT NULL DEFAULT 0 CHECK (submit_attempts >= 0),
  submit_retry_at INTEGER,
  expiry_notice_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  activated_at TEXT, submit_failure TEXT CHECK (
    submit_failure IS NULL OR submit_failure IN ('agent_limit_reached', 'rejected')
  ), submit_failure_at INTEGER,
  CHECK ((key_ciphertext IS NULL) = (key_nonce IS NULL)),
  CHECK ((request_json IS NULL) = (request_expires_at IS NULL)),
  CHECK (submission_json IS NULL OR submit_retry_at IS NOT NULL),
  CHECK (submit_retry_at IS NULL OR request_json IS NOT NULL)
)`,
  `CREATE UNIQUE INDEX te_delegations_one_open_request ON te_delegations ((request_json IS NOT NULL)) WHERE request_json IS NOT NULL`,
  `CREATE INDEX te_delegations_slot ON te_delegations (venue, network, status)`,
  `CREATE TABLE te_delegation_removal_watch (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  network TEXT NOT NULL CHECK (network IN ('mainnet', 'testnet')),
  address TEXT NOT NULL,
  since INTEGER NOT NULL
)`,
  `CREATE TABLE te_trading_policy (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  policy_json TEXT NOT NULL CHECK (json_valid(policy_json)),
  kill_switch_engaged INTEGER NOT NULL DEFAULT 0 CHECK (kill_switch_engaged IN (0, 1)),
  kill_switch_changed_at TEXT,
  kill_switch_changed_by TEXT CHECK (kill_switch_changed_by IN ('mobile', 'web', 'desktop')),
  updated_at TEXT,
  CHECK ((kill_switch_changed_at IS NULL) = (kill_switch_changed_by IS NULL))
)`,
  `CREATE TABLE te_venue_executions (
  client_order_id TEXT PRIMARY KEY,
  approval_id TEXT NOT NULL,
  leg INTEGER NOT NULL DEFAULT 0 CHECK (leg >= 0),
  bot_id TEXT,                          -- 提出它的 bot（不挂外键：bot 表不归本集；删 bot 时由组合根随 bot 行一起删）
  deployment_id TEXT,
  venue TEXT NOT NULL,
  network TEXT NOT NULL CHECK (network IN ('mainnet', 'testnet')),
  account TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'submitted', 'settled', 'unresolved')),
  request_json TEXT NOT NULL CHECK (json_valid(request_json)),
  outcome_json TEXT CHECK (outcome_json IS NULL OR json_valid(outcome_json)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  submitted_at TEXT,
  UNIQUE (approval_id, leg),
  CHECK ((outcome_json IS NULL) = (status IN ('pending', 'submitted'))),
  CHECK (bot_id IS NOT NULL OR deployment_id IS NOT NULL)
)`,
  `CREATE INDEX te_venue_executions_open ON te_venue_executions (status) WHERE status IN ('pending', 'submitted')`,
  `CREATE INDEX te_venue_executions_submitted ON te_venue_executions (network, submitted_at) WHERE submitted_at IS NOT NULL`,
];
/* eslint-enable no-restricted-syntax -- 与文件头的 disable 成对。 */
