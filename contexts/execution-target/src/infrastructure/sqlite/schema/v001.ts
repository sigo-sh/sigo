/* eslint-disable no-restricted-syntax -- DDL 里的中文是 SQL 注释，不是用户可见文案（ADR-0059 管的是 UI 文案）。 */
/**
 * execution_target 命名空间 v1（SIG-140，ADR-0327 §4）：云电脑的结算账与产物索引、桌面节点（节点 / nonce / ticket / 动作账 /
 * 审批手机 / 后台命令）。表 / 索引一律 `xt_` 前缀；与 bot 命名空间同住所有者 DO（节点 WebSocket 连的就是所有者 DO），互不引用外键。
 * 产物行不再挂 `bot_id` 外键：删 bot 时组合根显式 `deleteForBot`。无存量用户，从 v1 起（bot 侧旧表由 bot v4 删除）。
 * 🔒 已发布版本只增不改。
 */
export const EXECUTION_TARGET_SCHEMA_V1_STATEMENTS: readonly string[] = [
  `CREATE TABLE xt_computer_settlements (
  settlement_id TEXT PRIMARY KEY,
  day TEXT NOT NULL,                       -- UTC YYYY-MM-DD
  run_seconds TEXT NOT NULL,
  cost_usd TEXT NOT NULL,
  sources TEXT NOT NULL,                   -- JSON array
  ended_at TEXT NOT NULL,
  created_at TEXT NOT NULL
) WITHOUT ROWID`,
  `CREATE INDEX xt_computer_settlements_day ON xt_computer_settlements (day)`,
  `CREATE TABLE xt_computer_artifacts (
  artifact_id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  r2_key TEXT NOT NULL,
  name TEXT NOT NULL,
  file_name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK (size_bytes >= 0),
  created_at TEXT NOT NULL
) WITHOUT ROWID`,
  `CREATE INDEX xt_computer_artifacts_bot ON xt_computer_artifacts (bot_id)`,
  `CREATE INDEX xt_computer_artifacts_run ON xt_computer_artifacts (run_id)`,
  `CREATE TABLE xt_desktop_nodes (
  node_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  parent_session_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('enrolling','active','revoked')),
  public_key TEXT,
  enrollment_code_hash TEXT,
  enrollment_expires_at TEXT,
  mirror TEXT,
  disabled_remotely INTEGER NOT NULL DEFAULT 0 CHECK (disabled_remotely IN (0, 1)),
  app_version TEXT,
  last_seen_at TEXT,
  created_at TEXT NOT NULL
) WITHOUT ROWID`,
  `CREATE UNIQUE INDEX xt_desktop_nodes_name ON xt_desktop_nodes (lower(name))`,
  `CREATE UNIQUE INDEX xt_desktop_nodes_enrollment ON xt_desktop_nodes (enrollment_code_hash) WHERE enrollment_code_hash IS NOT NULL`,
  `CREATE TABLE xt_desktop_node_nonces (
  node_id TEXT NOT NULL REFERENCES xt_desktop_nodes(node_id) ON DELETE CASCADE,
  nonce TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  PRIMARY KEY (node_id, nonce)
) WITHOUT ROWID`,
  `CREATE TABLE xt_desktop_node_tickets (
  ticket_hash TEXT PRIMARY KEY,
  node_id TEXT NOT NULL REFERENCES xt_desktop_nodes(node_id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
) WITHOUT ROWID`,
  `CREATE TABLE xt_desktop_actions (
  action_id TEXT PRIMARY KEY,
  node_id TEXT NOT NULL,
  tool_call_id TEXT NOT NULL,
  action_hash TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('dispatched','settled','unresolved')),
  created_at TEXT NOT NULL,
  settled_at TEXT
, source TEXT NOT NULL DEFAULT 'user') WITHOUT ROWID`,
  `CREATE INDEX xt_desktop_actions_inflight ON xt_desktop_actions (node_id) WHERE state = 'dispatched'`,
  `CREATE TABLE xt_desktop_approvers (
  approver_id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  device_name TEXT NOT NULL,
  public_key TEXT NOT NULL,
  created_at TEXT NOT NULL
) WITHOUT ROWID`,
  `CREATE TABLE xt_desktop_approver_removals (
  node_id TEXT NOT NULL,
  approver_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (node_id, approver_id)
) WITHOUT ROWID`,
  `CREATE TABLE xt_desktop_approver_pairings (
  pairing_id TEXT PRIMARY KEY,
  node_id TEXT NOT NULL,
  approver_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  device_name TEXT NOT NULL,
  public_key TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','added','denied','invalid','expired','unavailable')),
  created_at TEXT NOT NULL
) WITHOUT ROWID`,
  `CREATE TABLE xt_desktop_commands (
  node_id TEXT NOT NULL,
  command_id TEXT NOT NULL,
  bot_id TEXT NOT NULL,
  summary TEXT NOT NULL,
  started_at TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('running','exited','killed')),
  exit_code INTEGER,
  killed_reason TEXT,
  ended_at TEXT,
  finished_at TEXT,
  wake_run_id TEXT,
  PRIMARY KEY (node_id, command_id),
  CHECK ((state = 'killed') = (killed_reason IS NOT NULL)),
  CHECK ((state = 'running') = (ended_at IS NULL))
) WITHOUT ROWID`,
  `CREATE INDEX xt_desktop_commands_bot ON xt_desktop_commands(bot_id, node_id)`,
];
/* eslint-enable no-restricted-syntax -- 与文件头的 disable 成对。 */
