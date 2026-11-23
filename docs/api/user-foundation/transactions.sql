-- 设计用 SQL，命名参数展示绑定语义，D1 实现时转换为 prepared statements。
-- 每个 name 块必须作为一个 D1 batch 提交，不能逐条独立提交。
-- now 等时间由注入时钟生成，token_hash 在验签通过后生成。

-- name: consume_login
INSERT INTO users (user_id, wallet_address, created_at, updated_at)
SELECT :new_user_id, wallet_address, :now, :now
FROM login_challenges
WHERE challenge_id = :challenge_id AND expires_at > :now
ON CONFLICT (wallet_address) DO NOTHING;

INSERT INTO user_sessions (token_hash, user_id, created_at, expires_at)
SELECT :token_hash, u.user_id, :now, :session_expires_at
FROM login_challenges c
JOIN users u ON u.wallet_address = c.wallet_address
WHERE c.challenge_id = :challenge_id AND c.expires_at > :now;

DELETE FROM login_challenges
WHERE challenge_id = :challenge_id AND expires_at > :now;

-- name: claim_username
-- 原主人的提前取回同样受 14 天冷却约束，过期占位在认领事务内释放。
DELETE FROM username_registry
WHERE username = :target
  AND held_until IS NOT NULL
  AND (
    held_until <= :now
    OR (
      user_id = :user_id
      AND NOT EXISTS (
        SELECT 1 FROM username_registry
        WHERE user_id = :user_id AND held_until IS NULL
          AND acquired_at > :cooldown_cutoff
      )
    )
  );

UPDATE username_registry
SET held_until = :new_hold_until
WHERE user_id = :user_id AND held_until IS NULL
  AND username <> :target AND acquired_at <= :cooldown_cutoff;

-- 必须是普通 INSERT：新名冲突要使整个 batch 回滚，不能忽略冲突或 REPLACE。
INSERT INTO username_registry (username, user_id, acquired_at, held_until)
SELECT :target, user_id, :now, NULL
FROM users
WHERE user_id = :user_id
  AND NOT EXISTS (
    SELECT 1 FROM username_registry
    WHERE user_id = :user_id AND held_until IS NULL
  );
