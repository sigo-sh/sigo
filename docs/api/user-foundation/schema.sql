-- 阅读与自检副本；与 apps/server/migrations/users/0001_user_foundation.sql 保持一致。
-- 时间由服务端生成，统一为 YYYY-MM-DDTHH:mm:ss.sssZ，禁止混合精度/时区。
-- 外键由 D1 强制执行，本地 SQLite 验证需显式启用 foreign_keys。

CREATE TABLE users (
  user_id TEXT NOT NULL PRIMARY KEY,
  wallet_address TEXT NOT NULL UNIQUE
    CHECK (length(wallet_address) = 42
      AND substr(wallet_address, 1, 2) = '0x'
      AND substr(wallet_address, 3) NOT GLOB '*[^0-9a-f]*'),
  display_name TEXT
    CHECK (display_name IS NULL OR length(display_name) BETWEEN 1 AND 40),
  avatar_id TEXT NOT NULL DEFAULT 'default'
    CHECK (avatar_id IN ('default', 'preset_01', 'preset_02', 'preset_03')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 保存服务端实际签发的完整原文，验签不接受客户端重建 message。
CREATE TABLE login_challenges (
  challenge_id TEXT NOT NULL PRIMARY KEY,
  wallet_address TEXT NOT NULL
    CHECK (length(wallet_address) = 42
      AND substr(wallet_address, 1, 2) = '0x'
      AND substr(wallet_address, 3) NOT GLOB '*[^0-9a-f]*'),
  message TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL CHECK (expires_at > created_at)
);
CREATE INDEX login_challenges_expiry ON login_challenges (expires_at);

-- 仅存 32 字节随机 bearer token 的 SHA-256 小写十六进制摘要。
CREATE TABLE user_sessions (
  token_hash TEXT NOT NULL PRIMARY KEY
    CHECK (length(token_hash) = 64 AND token_hash NOT GLOB '*[^0-9a-f]*'),
  user_id TEXT NOT NULL REFERENCES users (user_id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL CHECK (expires_at > created_at)
);
CREATE INDEX user_sessions_owner ON user_sessions (user_id);
CREATE INDEX user_sessions_expiry ON user_sessions (expires_at);

-- held_until=NULL 是当前名，非空是保留中的旧名。
-- users 不复制 username，避免两个“当前用户名”权威源。
CREATE TABLE username_registry (
  username TEXT NOT NULL PRIMARY KEY
    CHECK (length(username) BETWEEN 3 AND 20 AND username NOT GLOB '*[^a-z0-9]*'),
  user_id TEXT NOT NULL REFERENCES users (user_id) ON DELETE RESTRICT,
  acquired_at TEXT NOT NULL,
  held_until TEXT CHECK (held_until IS NULL OR held_until > acquired_at)
);
CREATE UNIQUE INDEX username_one_current_per_user
  ON username_registry (user_id) WHERE held_until IS NULL;
CREATE INDEX username_registry_expiry
  ON username_registry (held_until) WHERE held_until IS NOT NULL;

-- 关注图已迁到 SOCIAL_DB（SIGLA-1933，ADR-0235 决策 2），USER_DB 迁移 0009 删表；
-- 现行结构见 apps/server/migrations/social/0001_social_foundation.sql 与 docs/data/social-db。
