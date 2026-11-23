/**
 * model-access 命名空间 v1（SIG-141，ADR-0327 §4）：模型接入方式 / 服务商参照 / BYOK 凭证信封 / 模型槽。
 * 表名前缀 `model_`；由 bot 命名空间 v5 删掉的 `bot_model_*` 旧表迁来（无存量用户，不搬数据）。🔒 已发布版本只增不改。
 */
export const MODEL_ACCESS_SCHEMA_V1_STATEMENTS: readonly string[] = [
  `CREATE TABLE model_access (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  mode TEXT NOT NULL CHECK (mode IN ('hosted','byok')),
  changed_at TEXT NOT NULL
)`,
  `CREATE TABLE model_providers (
  provider TEXT PRIMARY KEY
)`,
  `CREATE TABLE model_credentials (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL REFERENCES model_providers (provider),
  key_ciphertext BLOB NOT NULL,
  key_nonce BLOB NOT NULL,
  dek_wrapped BLOB NOT NULL,
  kek_version INTEGER NOT NULL,
  key_last4 TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ok' CHECK (status IN ('ok','invalid_key','out_of_credit')),
  status_changed_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
, region TEXT CHECK (region IS NULL OR region IN ('intl','cn')), endpoint_name TEXT
  CHECK ((provider = 'custom') = (endpoint_name IS NOT NULL)), endpoint_base_url TEXT
  CHECK ((provider = 'custom') = (endpoint_base_url IS NOT NULL)), endpoint_models_json TEXT
  CHECK ((provider = 'custom') = (endpoint_models_json IS NOT NULL)))`,
  `CREATE UNIQUE INDEX model_credentials_one_per_preset ON model_credentials (provider) WHERE provider <> 'custom'`,
  `CREATE TABLE model_slots (
  slot TEXT PRIMARY KEY CHECK (slot IN ('chat','check')),
  credential_id TEXT NOT NULL REFERENCES model_credentials (id),
  model_id TEXT NOT NULL,
  updated_at TEXT NOT NULL
)`,
  `INSERT INTO model_providers (provider) VALUES ('anthropic'), ('openai'), ('deepseek'), ('openrouter'), ('kimi'), ('glm'), ('custom'), ('opencode_go')`,
];
