-- phase: expand
-- USER_DB 基线（SIG-72 / ADR-0318 §4.5）：由旧迁移全量 apply 后的 schema + 种子行压成，旧历史已删。
-- 之后的迁移从 0002 起，首行必须是 phase 头（scripts/release/migration-phase.mjs 守）。

CREATE TABLE users (
  user_id TEXT NOT NULL PRIMARY KEY,
  wallet_address TEXT NOT NULL UNIQUE
    CHECK (length(wallet_address) = 42
      AND substr(wallet_address, 1, 2) = '0x'
      AND substr(wallet_address, 3) NOT GLOB '*[^0-9a-f]*'),
  display_name TEXT
    CHECK (display_name IS NULL OR length(display_name) BETWEEN 1 AND 40),
  bio TEXT
    CHECK (bio IS NULL OR length(bio) BETWEEN 1 AND 160),
  -- preset = 预设头像 id（集合归 domain，库不枚举）；upload = R2 object key。
  avatar_kind TEXT NOT NULL DEFAULT 'preset'
    CHECK (avatar_kind IN ('preset','upload')),
  avatar_key TEXT NOT NULL DEFAULT 'default'
    CHECK (length(avatar_key) BETWEEN 1 AND 256),
  -- 徽章首版由运维脚本直写。
  badge TEXT NOT NULL DEFAULT 'none'
    CHECK (badge IN ('none','verified','official')),
  -- 注销墓碑（Apple 5.1.1(v)）：非空 = 资料隐藏、用户名进保留期、社交显示「已注销用户」。跨存储编排归 SIGLA-1925。
  deactivated_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE username_registry (
  username TEXT NOT NULL PRIMARY KEY
    CHECK (length(username) BETWEEN 3 AND 20 AND username NOT GLOB '*[^a-z0-9]*'),
  user_id TEXT NOT NULL REFERENCES users (user_id) ON DELETE RESTRICT,
  acquired_at TEXT NOT NULL,
  held_until TEXT CHECK (held_until IS NULL OR held_until > acquired_at)
);
CREATE TABLE user_external_accounts (
  user_id TEXT NOT NULL REFERENCES users (user_id),
  provider TEXT NOT NULL CHECK (provider IN ('x','telegram','discord','website')),
  handle TEXT NOT NULL CHECK (length(handle) BETWEEN 1 AND 100),
  verified_at TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, provider)
);
CREATE TABLE login_challenges (
  challenge_id TEXT NOT NULL PRIMARY KEY,
  wallet_address TEXT NOT NULL
    CHECK (length(wallet_address) = 42
      AND substr(wallet_address, 1, 2) = '0x'
      AND substr(wallet_address, 3) NOT GLOB '*[^0-9a-f]*'),
  message TEXT NOT NULL,
  login_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL CHECK (expires_at > created_at)
);
CREATE TABLE user_login_clock (id INTEGER PRIMARY KEY CHECK(id=1), ordinal INTEGER NOT NULL);
INSERT INTO user_login_clock VALUES(1,0);
CREATE TABLE user_login_devices (
  device_id TEXT NOT NULL PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  installation_id TEXT NOT NULL,
  name TEXT NOT NULL,
  platform TEXT NOT NULL,
  system TEXT NOT NULL,
  generation INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  revoked_at TEXT,
  notifications_revoked_generation INTEGER,
  revoked_through_generation INTEGER NOT NULL DEFAULT 0,
  login_order INTEGER NOT NULL DEFAULT 0,
  UNIQUE(user_id,installation_id)
);
CREATE TABLE user_favorite_operations (
  user_id TEXT NOT NULL REFERENCES users(user_id),
  operation_id TEXT NOT NULL,
  network TEXT NOT NULL,
  market_type TEXT NOT NULL,
  market_key TEXT NOT NULL,
  base_version INTEGER NOT NULL,
  requested_selected INTEGER NOT NULL,
  selected INTEGER NOT NULL,
  version INTEGER NOT NULL,
  cas_applied INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY(user_id,operation_id)
);
CREATE TABLE user_sessions (
  session_id TEXT NOT NULL PRIMARY KEY,
  access_token_hash TEXT NOT NULL UNIQUE
    CHECK (length(access_token_hash) = 64 AND access_token_hash NOT GLOB '*[^0-9a-f]*'),
  access_expires_at TEXT NOT NULL,
  refresh_token_hash TEXT NOT NULL UNIQUE
    CHECK (length(refresh_token_hash) = 64 AND refresh_token_hash NOT GLOB '*[^0-9a-f]*'),
  previous_refresh_token_hash TEXT
    CHECK (previous_refresh_token_hash IS NULL OR (length(previous_refresh_token_hash) = 64
      AND previous_refresh_token_hash NOT GLOB '*[^0-9a-f]*')),
  refresh_rotated_at TEXT,
  user_id TEXT NOT NULL REFERENCES users (user_id) ON DELETE RESTRICT,
  device_id TEXT REFERENCES user_login_devices (device_id),
  login_order INTEGER NOT NULL DEFAULT 0,
  client TEXT NOT NULL DEFAULT 'mobile'
    CHECK (client IN ('mobile','web','desktop')),
  device_label TEXT CHECK (device_label IS NULL OR length(device_label) BETWEEN 1 AND 80),
  ua TEXT CHECK (ua IS NULL OR length(ua) <= 512),
  ip_geo TEXT CHECK (ip_geo IS NULL OR length(ip_geo) <= 120),
  agent_address TEXT
    CHECK (agent_address IS NULL OR (length(agent_address) = 42
      AND substr(agent_address, 1, 2) = '0x'
      AND substr(agent_address, 3) NOT GLOB '*[^0-9a-f]*')),
  agent_name TEXT CHECK (agent_name IS NULL OR length(agent_name) BETWEEN 1 AND 16),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL CHECK (expires_at > created_at),
  last_seen_at TEXT,
  ended_at TEXT,
  -- 这把 agent 已确认从链上撤掉（撤销中继轮到 userRole = missing），或已被新设备同名顶替。
  -- 未过期且为空 = 仍占 HL named agent 名额（含已登出、待撤销的设备）。
  agent_revoked_at TEXT
, end_reason TEXT
  CHECK (end_reason IS NULL OR end_reason IN ('signed_out','revoked','compromised')));
CREATE TABLE user_session_retired_refresh_tokens (
  refresh_token_hash TEXT NOT NULL PRIMARY KEY
    CHECK (length(refresh_token_hash) = 64 AND refresh_token_hash NOT GLOB '*[^0-9a-f]*'),
  session_id TEXT NOT NULL REFERENCES user_sessions (session_id) ON DELETE CASCADE,
  retired_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS "user_favorites" (
  user_id TEXT NOT NULL REFERENCES users(user_id),
  network TEXT NOT NULL CHECK(network IN ('mainnet','testnet')),
  market_type TEXT NOT NULL CHECK(market_type IN ('perps','spot','outcome','trader')),
  market_key TEXT NOT NULL CHECK(length(market_key) BETWEEN 1 AND 128),
  selected INTEGER NOT NULL CHECK(selected IN (0,1)),
  version INTEGER NOT NULL CHECK(version > 0),
  last_operation_id TEXT NOT NULL,
  PRIMARY KEY(user_id,network,market_type,market_key),
  CHECK(
    market_type <> 'trader'
    OR (
      length(market_key) = 42
      AND substr(market_key, 1, 2) = '0x'
      AND substr(market_key, 3) NOT GLOB '*[^0-9a-f]*'
    )
  )
);
CREATE TABLE IF NOT EXISTS "user_settings" (
  user_id TEXT NOT NULL PRIMARY KEY REFERENCES users (user_id),
  show_trading_stats INTEGER NOT NULL DEFAULT 1 CHECK (show_trading_stats IN (0,1)),
  discoverable INTEGER NOT NULL DEFAULT 1 CHECK (discoverable IN (0,1)),
  updated_at TEXT NOT NULL
);
CREATE TABLE operators (
  operator_id TEXT NOT NULL PRIMARY KEY,
  -- Cloudflare Access 用户 ID（JWT `sub`）：主键之外的唯一身份；邮箱只做显示与对账。
  access_sub TEXT NOT NULL UNIQUE CHECK (length(access_sub) BETWEEN 1 AND 128),
  email TEXT NOT NULL CHECK (length(email) BETWEEN 3 AND 254),
  display_name TEXT NOT NULL CHECK (length(display_name) BETWEEN 1 AND 60),
  role TEXT NOT NULL CHECK (role IN ('reviewer','lead','access_admin')),
  status TEXT NOT NULL CHECK (status IN ('active','disabled')),
  -- 绑定的运营账号（ADR-0283 §6，SIGLA-2312 接线）：一个运营账号至多绑一个运营人员。
  persona_user_id TEXT UNIQUE REFERENCES users (user_id),
  -- 创建人：首个权限管理员由 runbook 直写，为 NULL。
  created_by TEXT REFERENCES operators (operator_id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE ops_audit (
  audit_id TEXT NOT NULL PRIMARY KEY,
  operator_id TEXT NOT NULL REFERENCES operators (operator_id),
  via TEXT NOT NULL CHECK (via IN ('console','persona')),
  action TEXT NOT NULL CHECK (length(action) BETWEEN 1 AND 64),
  target_kind TEXT NOT NULL CHECK (length(target_kind) BETWEEN 1 AND 32),
  target_id TEXT NOT NULL CHECK (length(target_id) BETWEEN 1 AND 128),
  reason TEXT CHECK (reason IS NULL OR length(reason) BETWEEN 1 AND 500),
  -- 动作专属的前后值（JSON 对象），不放个人数据正文。
  detail_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(detail_json)),
  request_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE ops_access_log (
  access_id TEXT NOT NULL PRIMARY KEY,
  operator_id TEXT NOT NULL REFERENCES operators (operator_id),
  resource_kind TEXT NOT NULL CHECK (resource_kind IN ('report','appeal','dm_conversation')),
  resource_id TEXT NOT NULL CHECK (length(resource_id) BETWEEN 1 AND 128),
  request_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX username_one_current_per_user
  ON username_registry (user_id) WHERE held_until IS NULL;
CREATE INDEX username_registry_expiry
  ON username_registry (held_until) WHERE held_until IS NOT NULL;
CREATE INDEX login_challenges_expiry ON login_challenges (expires_at);
CREATE INDEX user_sessions_owner ON user_sessions (user_id);
CREATE INDEX user_sessions_expiry ON user_sessions (expires_at);
CREATE INDEX user_sessions_device ON user_sessions (device_id);
CREATE INDEX user_sessions_previous_refresh ON user_sessions (previous_refresh_token_hash)
  WHERE previous_refresh_token_hash IS NOT NULL;
CREATE INDEX user_sessions_agent_slots ON user_sessions (user_id, agent_name, expires_at)
  WHERE agent_name IS NOT NULL AND agent_revoked_at IS NULL;
CREATE INDEX user_session_retired_refresh_tokens_session
  ON user_session_retired_refresh_tokens (session_id);
CREATE INDEX ops_audit_by_operator ON ops_audit (operator_id, created_at DESC);
CREATE INDEX ops_audit_by_target ON ops_audit (target_id, created_at DESC);
CREATE INDEX ops_audit_by_time ON ops_audit (created_at DESC);
CREATE INDEX ops_access_log_by_operator ON ops_access_log (operator_id, created_at DESC);
CREATE INDEX ops_access_log_by_resource ON ops_access_log (resource_id, created_at DESC);
CREATE INDEX ops_access_log_by_time ON ops_access_log (created_at DESC);
