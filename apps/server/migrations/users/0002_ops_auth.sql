-- phase: contract
-- 运营台身份模型换锚（ADR-0369 §1 / §10，SIG-259）：`operators` 去掉 Cloudflare Access `sub`，邮箱成唯一身份；
-- 新增自建登录所需凭据 / 恢复码 / challenge / 会话 / 一次性验证码表。
-- access_sub 带 UNIQUE，SQLite 不能 DROP COLUMN，只能重建表；旧 Worker 还读 access_sub，故本迁移是 contract。
-- `ops_audit` / `ops_access_log` 的 operator_id 外键指着这张表：D1 不能在事务里关外键，DROP 父表产生的
-- 待检查违例在重建后按同一 operator_id 恢复一致，故用 defer_foreign_keys 推迟到段尾再丢弃记账（D1 文档做法）。

PRAGMA defer_foreign_keys = ON;

CREATE TABLE operators_new (
  operator_id TEXT NOT NULL PRIMARY KEY,
  -- 规范化邮箱（trim + 小写）：登录标识与目录查找键，一个邮箱对应一个运营人员（ADR-0369 §1）。
  email TEXT NOT NULL UNIQUE CHECK (length(email) BETWEEN 3 AND 254 AND email = lower(email)),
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
-- 存量行的邮箱历史上只做显示，可能带大写；迁移到「邮箱即身份」时统一规范化。
INSERT INTO operators_new(operator_id,email,display_name,role,status,persona_user_id,created_by,created_at,updated_at)
  SELECT operator_id,lower(trim(email)),display_name,role,status,persona_user_id,created_by,created_at,updated_at
  FROM operators;
DROP TABLE operators;
ALTER TABLE operators_new RENAME TO operators;
-- DROP 旧表记下的待检查违例已由上面的同 ID 重建消解；关闭推迟后 SQLite 不再报账（D1 文档：事务内设置只在本次生效）。
PRAGMA defer_foreign_keys = OFF;

-- 已确认的第二因子（现在只有 TOTP）：secret 由 AES-GCM 加密后落库（ADR-0369 §5），密钥在 `OPS_CREDENTIAL_KEY`。
CREATE TABLE ops_credentials (
  operator_id TEXT NOT NULL PRIMARY KEY REFERENCES operators (operator_id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('totp')),
  -- 密文（base64，含 iv / tag）；明文 secret 永不出库。
  secret_ciphertext TEXT NOT NULL CHECK (length(secret_ciphertext) BETWEEN 1 AND 1024),
  -- 首次用 TOTP 码验证通过的确认时刻；NULL = 注册未完成，不能用于登录。
  confirmed_at TEXT,
  created_at TEXT NOT NULL
);

-- 一次性恢复码：注册 TOTP 时下发 8 个，只用 hash；用掉置 used_at，不删行（审计要能对上）。
CREATE TABLE ops_recovery_codes (
  code_hash TEXT NOT NULL PRIMARY KEY
    CHECK (length(code_hash) = 64 AND code_hash NOT GLOB '*[^0-9a-f]*'),
  operator_id TEXT NOT NULL REFERENCES operators (operator_id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  used_at TEXT
);

-- 第一因子通过后签发的单次 challenge（5 分钟，凭它 + TOTP 码完成登录）：DB 只存 hash。
CREATE TABLE ops_login_challenges (
  challenge_id TEXT NOT NULL PRIMARY KEY,
  operator_id TEXT NOT NULL REFERENCES operators (operator_id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('totp')),
  challenge_hash TEXT NOT NULL UNIQUE
    CHECK (length(challenge_hash) = 64 AND challenge_hash NOT GLOB '*[^0-9a-f]*'),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  expires_at TEXT NOT NULL CHECK (expires_at > created_at),
  created_at TEXT NOT NULL
);

-- 运营台会话（ADR-0369 §3 / §4）：43 位不透明 token 的 SHA-256，12 小时绝对过期；登出即删行。
-- `totp_verified_at` = 这段会话完成第二因子的时刻（TOTP 登录 / 恢复码 / 注册确认）；
-- NULL = 单因子会话（未注册 TOTP 的首次登录），只能打 `/auth/*`，业务 API 由 opsAccess 403。
CREATE TABLE ops_sessions (
  token_hash TEXT NOT NULL PRIMARY KEY
    CHECK (length(token_hash) = 64 AND token_hash NOT GLOB '*[^0-9a-f]*'),
  operator_id TEXT NOT NULL REFERENCES operators (operator_id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL CHECK (expires_at > created_at),
  user_agent TEXT CHECK (user_agent IS NULL OR length(user_agent) <= 512),
  totp_verified_at TEXT
);

-- 邮箱 OTP（第一因子）：单邮箱同时只有一个有效码，重新发起即覆盖；10 分钟过期，最多 5 次尝试。只存 hash。
CREATE TABLE ops_otp_codes (
  email TEXT NOT NULL PRIMARY KEY
    CHECK (length(email) BETWEEN 3 AND 254 AND email = lower(email)),
  code_hash TEXT NOT NULL CHECK (length(code_hash) = 64 AND code_hash NOT GLOB '*[^0-9a-f]*'),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  expires_at TEXT NOT NULL CHECK (expires_at > created_at),
  created_at TEXT NOT NULL
);

CREATE INDEX ops_sessions_by_operator ON ops_sessions (operator_id);
CREATE INDEX ops_sessions_by_expiry ON ops_sessions (expires_at);
CREATE INDEX ops_login_challenges_by_expiry ON ops_login_challenges (expires_at);
CREATE INDEX ops_login_challenges_by_operator ON ops_login_challenges (operator_id);
CREATE INDEX ops_recovery_codes_unused ON ops_recovery_codes (operator_id) WHERE used_at IS NULL;
CREATE INDEX ops_otp_codes_by_expiry ON ops_otp_codes (expires_at);
