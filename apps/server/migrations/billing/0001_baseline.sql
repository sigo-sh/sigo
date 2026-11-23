-- phase: expand
-- BILLING_DB 基线（SIG-72 / ADR-0318 §4.5）：由旧迁移全量 apply 后的 schema + 种子行压成，旧历史已删。
-- 之后的迁移从 0002 起，首行必须是 phase 头（scripts/release/migration-phase.mjs 守）。

CREATE TABLE plans (
  plan_key TEXT NOT NULL PRIMARY KEY
    CHECK (length(plan_key) BETWEEN 1 AND 32 AND plan_key NOT GLOB '*[^a-z_]*'),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 40),
  rank INTEGER NOT NULL UNIQUE CHECK (rank >= 0),
  is_public INTEGER NOT NULL DEFAULT 1 CHECK (is_public IN (0,1)),
  -- 法币通道扣款失败后保留访问的天数；加密预付无宽限（ADR-0236 决策 9）。
  grace_days INTEGER NOT NULL DEFAULT 0 CHECK (grace_days >= 0),
  created_at TEXT NOT NULL,
  retired_at TEXT
);
INSERT INTO plans VALUES('free','Free',0,1,0,'2026-11-19T15:26:25.631Z',NULL);
INSERT INTO plans VALUES('pro','Pro',10,1,7,'2026-11-19T15:26:25.631Z',NULL);
INSERT INTO plans VALUES('max','Max',20,1,7,'2026-11-19T15:26:25.631Z',NULL);
CREATE TABLE features (
  feature_key TEXT NOT NULL PRIMARY KEY
    CHECK (length(feature_key) BETWEEN 1 AND 64 AND feature_key NOT GLOB '*[^a-z_.]*'),
  kind TEXT NOT NULL CHECK (kind IN ('limit','flag')),
  -- 计数与拦截归各执行方自己（ADR-0236 决策 13）；本库只下发档位。
  enforced_by TEXT NOT NULL CHECK (enforced_by IN ('bot','strategy','server','social')),
  description TEXT NOT NULL CHECK (length(description) BETWEEN 1 AND 200)
);
INSERT INTO features VALUES('bot.routines.max','limit','bot','同时生效的 Routine 数上限');
INSERT INTO features VALUES('bot.search_per_day','limit','bot','每 UTC 日网页检索次数上限');
INSERT INTO features VALUES('bot.push_per_day','limit','bot','每 UTC 日 Bot 推送条数上限');
INSERT INTO features VALUES('strategy.backtests_per_day','limit','strategy','每 UTC 日回测次数上限');
INSERT INTO features VALUES('strategy.deployments.max','limit','strategy','同时运行的策略部署数上限');
INSERT INTO features VALUES('social.groups_owned.max','limit','social','可拥有的群组数上限');
INSERT INTO features VALUES('social.channels.enabled','flag','social','群组可开启频道列表');
INSERT INTO features VALUES('bot.hosted_premium_model','flag','bot','托管模式是否路由到高档模型');
INSERT INTO features VALUES('bot.platform_allowance_daily','limit','bot','每 UTC 日平台额度（micro-USD 整数）');
INSERT INTO features VALUES('bot.computer','flag','bot','所有者能否使用云电脑');
INSERT INTO features VALUES('bot.custom_mcp_servers.max','limit','bot','所有者可添加的自加远端 MCP server 数');
CREATE TABLE plan_features (
  plan_key TEXT NOT NULL REFERENCES plans (plan_key),
  feature_key TEXT NOT NULL REFERENCES features (feature_key),
  value INTEGER CHECK (value IS NULL OR value >= 0),
  PRIMARY KEY (plan_key, feature_key)
);
INSERT INTO plan_features VALUES('free','bot.routines.max',20);
INSERT INTO plan_features VALUES('free','bot.search_per_day',30);
INSERT INTO plan_features VALUES('free','bot.push_per_day',30);
INSERT INTO plan_features VALUES('free','strategy.backtests_per_day',100);
INSERT INTO plan_features VALUES('free','strategy.deployments.max',10);
INSERT INTO plan_features VALUES('free','social.groups_owned.max',1);
INSERT INTO plan_features VALUES('free','social.channels.enabled',0);
INSERT INTO plan_features VALUES('pro','bot.routines.max',100);
INSERT INTO plan_features VALUES('pro','bot.search_per_day',150);
INSERT INTO plan_features VALUES('pro','bot.push_per_day',150);
INSERT INTO plan_features VALUES('pro','strategy.backtests_per_day',500);
INSERT INTO plan_features VALUES('pro','strategy.deployments.max',50);
INSERT INTO plan_features VALUES('pro','social.groups_owned.max',10);
INSERT INTO plan_features VALUES('pro','social.channels.enabled',1);
INSERT INTO plan_features VALUES('max','bot.routines.max',NULL);
INSERT INTO plan_features VALUES('max','bot.search_per_day',NULL);
INSERT INTO plan_features VALUES('max','bot.push_per_day',NULL);
INSERT INTO plan_features VALUES('max','strategy.backtests_per_day',NULL);
INSERT INTO plan_features VALUES('max','strategy.deployments.max',NULL);
INSERT INTO plan_features VALUES('max','social.groups_owned.max',NULL);
INSERT INTO plan_features VALUES('max','social.channels.enabled',1);
INSERT INTO plan_features VALUES('free','bot.platform_allowance_daily',100000);
INSERT INTO plan_features VALUES('free','bot.hosted_premium_model',0);
INSERT INTO plan_features VALUES('free','bot.computer',1);
INSERT INTO plan_features VALUES('pro','bot.computer',1);
INSERT INTO plan_features VALUES('max','bot.computer',1);
INSERT INTO plan_features VALUES('free','bot.custom_mcp_servers.max',1);
INSERT INTO plan_features VALUES('pro','bot.custom_mcp_servers.max',10);
INSERT INTO plan_features VALUES('max','bot.custom_mcp_servers.max',10);
CREATE TABLE prices (
  price_id TEXT NOT NULL PRIMARY KEY,
  plan_key TEXT NOT NULL REFERENCES plans (plan_key),
  channel TEXT NOT NULL CHECK (channel IN ('stripe','apple','crypto')),
  provider_ref TEXT CHECK (provider_ref IS NULL OR length(provider_ref) BETWEEN 1 AND 128),
  interval TEXT NOT NULL CHECK (interval IN ('month','year')),
  interval_count INTEGER NOT NULL DEFAULT 1 CHECK (interval_count > 0),
  amount TEXT NOT NULL CHECK (
    amount GLOB '[0-9]*' AND amount NOT GLOB '*[^0-9.]*'
    AND amount NOT GLOB '*.*.*' AND amount NOT GLOB '*.'
  ),
  currency TEXT NOT NULL CHECK (currency IN ('USD','USDC')),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  provider_mode TEXT NOT NULL CHECK (provider_mode IN ('live','sandbox')),
  created_at TEXT NOT NULL,
  -- 加密通道以 USDC 计价、无外部引用；法币通道必须有外部引用且以 USD 计价。
  CHECK ((channel = 'crypto') = (provider_ref IS NULL)),
  CHECK ((channel = 'crypto') = (currency = 'USDC')),
  -- 供 plan_subscriptions 的复合外键：订阅的档位 / 通道 / 模式必须与所引价格一致。
  UNIQUE (price_id, plan_key, channel, provider_mode)
);
CREATE TABLE billing_customers (
  user_id TEXT NOT NULL PRIMARY KEY,
  stripe_customer_id TEXT UNIQUE CHECK (stripe_customer_id IS NULL OR length(stripe_customer_id) BETWEEN 1 AND 128),
  -- 我方生成、交给 StoreKit 的 appAccountToken，Apple 通知原样带回，用来把交易对到 user_id。
  -- Apple 要求 UUID 格式（此列不用 ULID）；存小写。
  apple_app_account_token TEXT NOT NULL UNIQUE CHECK (
    length(apple_app_account_token) = 36
    AND substr(apple_app_account_token, 9, 1) = '-' AND substr(apple_app_account_token, 14, 1) = '-'
    AND substr(apple_app_account_token, 19, 1) = '-' AND substr(apple_app_account_token, 24, 1) = '-'
    AND replace(apple_app_account_token, '-', '') NOT GLOB '*[^0-9a-f]*'
    AND length(replace(apple_app_account_token, '-', '')) = 32
  ),
  stripe_email TEXT CHECK (stripe_email IS NULL OR length(stripe_email) BETWEEN 3 AND 320),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE plan_subscriptions (
  subscription_id TEXT NOT NULL PRIMARY KEY,
  user_id TEXT NOT NULL,
  plan_key TEXT NOT NULL REFERENCES plans (plan_key),
  price_id TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('stripe','apple','crypto')),
  provider_ref TEXT CHECK (provider_ref IS NULL OR length(provider_ref) BETWEEN 1 AND 128),
  provider_mode TEXT NOT NULL CHECK (provider_mode IN ('live','sandbox')),
  status TEXT NOT NULL CHECK (status IN ('active','past_due','grace','expired','revoked')),
  auto_renew INTEGER NOT NULL CHECK (auto_renew IN (0,1)),
  current_period_start TEXT NOT NULL,
  current_period_end TEXT NOT NULL,
  access_until TEXT NOT NULL,
  canceled_at TEXT,
  ended_at TEXT,
  revoked_at TEXT,
  source_updated_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (current_period_end > current_period_start),
  CHECK (access_until >= current_period_start),
  CHECK ((channel = 'crypto') = (provider_ref IS NULL)),
  -- 加密预付不自动续费（ADR-0236 决策 4）。
  CHECK (channel <> 'crypto' OR auto_renew = 0),
  -- status 与 revoked_at 表达同一事实，二者必须一致（约定 7）。
  CHECK ((status = 'revoked') = (revoked_at IS NOT NULL)),
  FOREIGN KEY (price_id, plan_key, channel, provider_mode)
    REFERENCES prices (price_id, plan_key, channel, provider_mode)
);
CREATE TABLE transactions (
  transaction_id TEXT NOT NULL PRIMARY KEY,
  user_id TEXT NOT NULL,
  subscription_id TEXT REFERENCES plan_subscriptions (subscription_id),
  channel TEXT NOT NULL CHECK (channel IN ('stripe','apple','crypto','manual')),
  -- Stripe invoice / charge id、Apple transactionId、链上 tx hash；manual 可空。
  provider_txn_ref TEXT CHECK (provider_txn_ref IS NULL OR length(provider_txn_ref) BETWEEN 1 AND 128),
  kind TEXT NOT NULL CHECK (kind IN ('purchase','renewal','upgrade','refund','chargeback','comp')),
  amount TEXT NOT NULL CHECK (
    (amount GLOB '[0-9]*' OR amount GLOB '-[0-9]*')
    AND substr(amount, 2) NOT GLOB '*[^0-9.]*'
    AND amount NOT GLOB '*.*.*' AND amount NOT GLOB '*.'
  ),
  -- 法币币种随通道结算（Apple 可能是本地币种），故不收窄到 USD / USDC，只校 ISO 形状。
  currency TEXT NOT NULL CHECK (currency GLOB '[A-Z][A-Z][A-Z]' OR currency GLOB '[A-Z][A-Z][A-Z][A-Z]'),
  period_start TEXT,
  period_end TEXT,
  occurred_at TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  refunds_transaction_id TEXT REFERENCES transactions (transaction_id),
  CHECK (channel = 'manual' OR provider_txn_ref IS NOT NULL),
  -- 退款 / 拒付恒为负；其余恒非负。
  CHECK ((kind IN ('refund','chargeback')) = (amount GLOB '-*')),
  CHECK (refunds_transaction_id IS NULL OR kind IN ('refund','chargeback')),
  CHECK (period_start IS NULL OR period_end IS NULL OR period_end > period_start)
);
CREATE TABLE provider_sync_cursors (
  source TEXT NOT NULL PRIMARY KEY CHECK (length(source) BETWEEN 1 AND 64),
  cursor TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE provider_events (
  channel TEXT NOT NULL CHECK (channel IN ('stripe','apple','crypto','reconcile','manual')),
  event_id TEXT NOT NULL CHECK (length(event_id) BETWEEN 1 AND 128),
  event_type TEXT NOT NULL CHECK (length(event_type) BETWEEN 1 AND 128),
  payload_json TEXT NOT NULL,
  received_at TEXT NOT NULL,
  processed_at TEXT,
  outcome TEXT CHECK (outcome IN ('applied','ignored','failed')),
  error TEXT CHECK (error IS NULL OR length(error) <= 2000),
  subscription_id TEXT,
  PRIMARY KEY (channel, event_id),
  CHECK ((processed_at IS NULL) = (outcome IS NULL)),
  CHECK (error IS NULL OR outcome = 'failed')
);
CREATE TABLE entitlement_grants (
  grant_id TEXT NOT NULL PRIMARY KEY,
  user_id TEXT NOT NULL,
  plan_key TEXT NOT NULL REFERENCES plans (plan_key),
  starts_at TEXT NOT NULL,
  ends_at TEXT,
  reason TEXT NOT NULL CHECK (length(reason) BETWEEN 1 AND 200),
  granted_by TEXT NOT NULL CHECK (length(granted_by) BETWEEN 1 AND 128),
  revoked_at TEXT,
  created_at TEXT NOT NULL,
  CHECK (ends_at IS NULL OR ends_at > starts_at)
);
CREATE TABLE entitlements (
  user_id TEXT NOT NULL PRIMARY KEY,
  plan_key TEXT NOT NULL REFERENCES plans (plan_key),
  source TEXT NOT NULL CHECK (source IN ('subscription','grant')),
  source_id TEXT NOT NULL,
  access_until TEXT,
  version INTEGER NOT NULL CHECK (version > 0),
  computed_at TEXT NOT NULL
);
CREATE TABLE allowance_grants (
  grant_id TEXT NOT NULL PRIMARY KEY CHECK (length(grant_id) = 26),
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (length(kind) BETWEEN 1 AND 64 AND kind NOT GLOB '*[^a-z_]*'),
  amount_usd TEXT NOT NULL CHECK (
    amount_usd GLOB '[0-9]*' AND amount_usd NOT GLOB '*[^0-9.]*'
    AND amount_usd NOT GLOB '*.*.*' AND amount_usd NOT GLOB '*.'
    -- 只用于校验「为正」，不参与任何算账。
    AND CAST(amount_usd AS REAL) > 0
  ),
  currency TEXT NOT NULL CHECK (currency IN ('USD')),
  starts_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  CHECK (expires_at > starts_at)
);
CREATE TABLE IF NOT EXISTS "crypto_orders" (
  order_id TEXT NOT NULL PRIMARY KEY,
  user_id TEXT NOT NULL,
  -- 客户端生成的 ULID 幂等键（约定 9）；同一用户同一键只建一张单，重放返回首次那行。
  operation_id TEXT NOT NULL CHECK (length(operation_id) = 26),
  price_id TEXT NOT NULL REFERENCES prices (price_id),
  network TEXT NOT NULL CHECK (network IN ('mainnet','testnet')),
  asset TEXT NOT NULL CHECK (asset IN ('USDC')),
  pay_from_address TEXT NOT NULL CHECK (
    length(pay_from_address) = 42 AND substr(pay_from_address, 1, 2) = '0x'
    AND substr(pay_from_address, 3) NOT GLOB '*[^0-9a-f]*'
  ),
  pay_to_address TEXT NOT NULL CHECK (
    length(pay_to_address) = 42 AND substr(pay_to_address, 1, 2) = '0x'
    AND substr(pay_to_address, 3) NOT GLOB '*[^0-9a-f]*'
  ),
  -- 应付额 = 下单时价格行的标价（决策 4′，无尾数）。
  expected_amount TEXT NOT NULL CHECK (
    expected_amount GLOB '[0-9]*' AND expected_amount NOT GLOB '*[^0-9.]*'
    AND expected_amount NOT GLOB '*.*.*' AND expected_amount NOT GLOB '*.'
  ),
  status TEXT NOT NULL CHECK (status IN ('pending','paid','credited','underpaid','expired','canceled')),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  paid_tx_hash TEXT CHECK (
    paid_tx_hash IS NULL OR (
      length(paid_tx_hash) = 66 AND substr(paid_tx_hash, 1, 2) = '0x'
      AND substr(paid_tx_hash, 3) NOT GLOB '*[^0-9a-f]*'
    )
  ),
  -- 实收 = 账本行金额 − 转账费（新收款地址首笔转入扣 1 USDC，见 docs/spikes/crypto-prepay-usdsend）。
  paid_amount TEXT CHECK (
    paid_amount IS NULL OR (
      paid_amount GLOB '[0-9]*' AND paid_amount NOT GLOB '*[^0-9.]*'
      AND paid_amount NOT GLOB '*.*.*' AND paid_amount NOT GLOB '*.'
    )
  ),
  paid_at TEXT,
  credited_subscription_id TEXT REFERENCES plan_subscriptions (subscription_id),
  credited_at TEXT,
  CHECK (expires_at > created_at),
  -- 到账三元组：已到账（含少付）才有，且三列同生同死。晚到款 expired → credited 离开 expired 态即合法（决策 21）。
  CHECK (
    (status IN ('paid','credited','underpaid'))
    = (paid_tx_hash IS NOT NULL AND paid_amount IS NOT NULL AND paid_at IS NOT NULL)
  ),
  CHECK (paid_tx_hash IS NOT NULL OR (paid_amount IS NULL AND paid_at IS NULL)),
  CHECK ((status = 'credited') = (credited_subscription_id IS NOT NULL AND credited_at IS NOT NULL)),
  CHECK (credited_subscription_id IS NOT NULL OR credited_at IS NULL),
  UNIQUE (user_id, operation_id)
);
CREATE TRIGGER plan_features_flag_value_insert BEFORE INSERT ON plan_features
WHEN (SELECT kind FROM features WHERE feature_key = NEW.feature_key) = 'flag'
  AND (NEW.value IS NULL OR NEW.value NOT IN (0,1))
BEGIN
  SELECT RAISE(ABORT, 'plan_features: flag value must be 0 or 1');
END;
CREATE TRIGGER plan_features_flag_value_update BEFORE UPDATE OF value, feature_key ON plan_features
WHEN (SELECT kind FROM features WHERE feature_key = NEW.feature_key) = 'flag'
  AND (NEW.value IS NULL OR NEW.value NOT IN (0,1))
BEGIN
  SELECT RAISE(ABORT, 'plan_features: flag value must be 0 or 1');
END;
CREATE UNIQUE INDEX prices_provider_ref
  ON prices (channel, provider_ref, provider_mode) WHERE provider_ref IS NOT NULL;
CREATE INDEX plan_subscriptions_user_status ON plan_subscriptions (user_id, status);
CREATE INDEX plan_subscriptions_live_access_until
  ON plan_subscriptions (access_until) WHERE status IN ('active','past_due','grace');
CREATE UNIQUE INDEX plan_subscriptions_provider_ref
  ON plan_subscriptions (channel, provider_ref, provider_mode) WHERE provider_ref IS NOT NULL;
CREATE UNIQUE INDEX plan_subscriptions_one_crypto
  ON plan_subscriptions (user_id, channel, provider_mode)
  WHERE channel = 'crypto' AND status NOT IN ('expired','revoked') AND ended_at IS NULL;
CREATE UNIQUE INDEX transactions_provider_txn_ref
  ON transactions (channel, provider_txn_ref) WHERE provider_txn_ref IS NOT NULL;
CREATE INDEX transactions_user_occurred ON transactions (user_id, occurred_at DESC);
CREATE INDEX provider_events_unprocessed ON provider_events (processed_at) WHERE processed_at IS NULL;
CREATE INDEX provider_events_subscription ON provider_events (subscription_id, received_at);
CREATE INDEX entitlement_grants_user_ends ON entitlement_grants (user_id, ends_at);
CREATE UNIQUE INDEX allowance_grants_one_starter
  ON allowance_grants (user_id, kind) WHERE kind = 'starter';
CREATE UNIQUE INDEX allowance_grants_one_starter_deposit_bonus
  ON allowance_grants (user_id, kind) WHERE kind = 'starter_deposit_bonus';
CREATE INDEX allowance_grants_user ON allowance_grants (user_id, created_at);
CREATE UNIQUE INDEX crypto_orders_one_pending
  ON crypto_orders (user_id, network) WHERE status = 'pending';
CREATE UNIQUE INDEX crypto_orders_paid_tx ON crypto_orders (paid_tx_hash) WHERE paid_tx_hash IS NOT NULL;
CREATE INDEX crypto_orders_status_expires ON crypto_orders (status, expires_at);
CREATE INDEX crypto_orders_user_match ON crypto_orders (user_id, network, status, created_at);
