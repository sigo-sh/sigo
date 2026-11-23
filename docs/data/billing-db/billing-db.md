<!-- 生成文件，勿手改。改语义：docs/data/billing-db/annotations.json；改结构：写迁移。重新生成：pnpm schema-docs build billing-db -->
# BILLING_DB 数据字典

> Sigla 自己的营收账本：档位与权益目录、付费订阅、账本、加密预付订单、通道事件 inbox、运维授予与权益投影。
>
> 用户身份归 USER_DB；额度的计数与拦截归各执行方（bot / strategy / social DO）；用户在 HL 的金融状态归 HL L1（ADR-0083）。法币侧的订阅与扣款权威在 Stripe / Apple，本库是投影 + 对账。

- 引擎：Cloudflare D1（SQLite）；绑定：BILLING_DB（apps/server/wrangler.local.jsonc；远端待手动创建）
- 迁移：`apps/server/migrations/billing`（0001_baseline.sql）
- 迁移指纹：`sha256:8d9bb2f82c163c8c`（语义层已对齐）
- 通用语言：[contexts/billing/CONTEXT.md](../../../contexts/billing/CONTEXT.md)
- 人读版：[billing-db.html](./billing-db.html)；结构原始数据：[schema.json](./schema.json)

## 约定

- 时间为服务端 ISO TEXT；新业务 ID 用 kernel newUlid()；Apple appAccountToken 例外，须 UUID。
- 金额 TEXT 十进制 + currency，库里 CHECK 十进制形状，代码全程 BigNumber。地址小写 hex CHECK。
- 支付通道模式列叫 provider_mode（live / sandbox），与部署环境、HL network 三轴独立。
- 跨库 user_id 无外键。每条通道事件的处理 = 一个 db.batch：先写 provider_events，再改订阅 / 账本 / 权益。
- 本票只建 schema 与 domain 纯函数；下述处理流程是后续通道处理器必须遵守的契约（ADR-0236）。

## 板块与表

| 板块 | 回答的问题 | 表 |
|---|---|---|
| 目录 | 有哪些档位、每档给多少额度、标价多少 | `features` `plan_features` `plans` `prices` |
| 付费订阅 | 谁在哪条通道上付了什么、访问到何时 | `billing_customers` `plan_subscriptions` |
| 账本与加密收款 | 收了多少钱、退了多少、哪笔链上转账对哪张单 | `crypto_orders` `provider_sync_cursors` `transactions` |
| 通道事件 | 通道发来了什么、处理了没有 | `provider_events` |
| 权益 | 这个用户现在是哪一档 | `entitlement_grants` `entitlements` |
| 模型额度发放 | 这个用户领过哪些起步额度、多少、何时到期 | `allowance_grants` |

## 聚合（DDD）

### PlanCatalog

- 根：`plans`；成员表：`plans`、`features`、`plan_features`、`prices`
- 档位、权益键、每档额度与标价；运维 / 定价票通过迁移维护。
- 领域对象：
  - `PlanKey / FeatureKey / FREE_PLAN_KEY` — `contexts/billing/src/domain/billing.types.ts`

| 不变量 | 保证方 | 位置 |
|---|---|---|
| rank 全表唯一 | db | plans.rank UNIQUE |
| free 存在且覆盖全部权益键 | sql | 0001 种子；billingDb.integration.test.ts 守 |
| flag 额度只能 0 / 1 | db | plan_features_flag_value_insert / _update |
| 加密价格无外部引用且以 USDC 计价，法币价格反之 | db | prices CHECK |
| 同一通道外部价格引用（同模式）只一行 | db | prices_provider_ref |

### PlanSubscription

- 根：`plan_subscriptions`；成员表：`plan_subscriptions`、`billing_customers`
- 一条通道上的可续期访问及用户在各通道的客户身份。
- 领域对象：
  - `mapStripeStatus / mapAppleNotification` — `contexts/billing/src/domain/providerStatus.ts`
  - `accessUntil / prorateCryptoUpgrade` — `contexts/billing/src/domain/billingRules.ts`

| 不变量 | 保证方 | 位置 |
|---|---|---|
| Apple originalTransactionId / Stripe subscription id（同模式）只绑一个用户、一行 | db | plan_subscriptions_provider_ref |
| 加密预付每用户每 provider_mode 至多一条有效订阅（过期 / 撤销 / 已结束的不占名额） | db | plan_subscriptions_one_crypto |
| 档位 / 通道 / 模式与所引价格一致 | db | plan_subscriptions 复合外键 → prices |
| 当期末晚于期初；revoked 与 revoked_at 一致；加密不自动续费 | db | plan_subscriptions CHECK |
| 乱序事件不回退状态 | sql | 处理器按 source_updated_at 条件写（后续票） |
| appAccountToken 小写 UUID 且唯一 | db | billing_customers CHECK / UNIQUE |

生命周期「付费订阅状态」：active / past_due / grace / expired / revoked

- active → past_due：Stripe past_due / unpaid；Apple DID_FAIL_TO_RENEW（无宽限）
- active → grace：Apple DID_FAIL_TO_RENEW + GRACE_PERIOD
- past_due → active：Stripe invoice.paid；Apple DID_RENEW
- grace → expired：Apple GRACE_PERIOD_EXPIRED
- active → expired：Stripe canceled / incomplete_expired / paused；Apple EXPIRED；加密时段到期
- active → revoked：全额退款 / 拒付 / Apple REFUND · REVOKE

### RevenueLedger

- 根：`transactions`；成员表：`transactions`
- 只追加的营收账本；退款为负并指回原交易。
- 领域对象：
  - `TransactionKind` — `contexts/billing/src/domain/billing.types.ts`

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 同一通道凭证只入账一次 | db | transactions_provider_txn_ref |
| 退款 / 拒付为负、其余非负；金额为十进制 | db | transactions CHECK |
| 非 manual 通道必须带凭证 | db | transactions CHECK |

### CryptoOrder

- 根：`crypto_orders`；成员表：`crypto_orders`
- 加密预付的待付单；链上转账是凭证。
- 领域对象：
  - `cryptoExpectedAmount / CRYPTO_ORDER_TTL_MINUTES` — `contexts/billing/src/domain/billingRules.ts`
  - `judgeCryptoPayment / planCryptoCredit` — `contexts/billing/src/domain/cryptoPrepay.ts`

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 每用户每网络至多一张 pending 单 | db | crypto_orders_one_pending |
| 同一用户同一 operation_id 只建一张单（重放回首次回执） | db | crypto_orders UNIQUE (user_id, operation_id) |
| 同一笔链上转账只认一张单 | db | crypto_orders_paid_tx |
| 到账三元组 / 入账两列跟随状态；过期晚于创建 | db | crypto_orders CHECK |
| 付款人是用户的 users.wallet_address；先认 pending，没有再认 90 天内最近一张 expired | domain | matchCryptoOrder（contexts/billing/src/domain/cryptoPrepay.ts） |
| 实收 ≥ 应付才入权益，否则 underpaid 终态 | domain | judgeCryptoPayment |
| 转账真实到账 | external | HL L1 账本 userNonFundingLedgerUpdates（internalTransfer / send，SIGLA-1932 spike） |

生命周期「订单状态」：pending / paid / credited / underpaid / expired / canceled

- pending → credited：链上转账按付款人命中且实收 ≥ 应付（同 batch 写 transactions + plan_subscriptions + entitlements）
- pending → underpaid：命中但实收不足（终态）
- pending → expired：cron：expires_at 已过
- expired → credited：晚到款命中（90 天内最近一张 expired）
- expired → underpaid：晚到款命中但实收不足
- pending → canceled：同用户同网络再下单

### ProviderEventInbox（辅助）

- 根：`provider_events`；成员表：`provider_events`、`provider_sync_cursors`
- 通道事件去重 inbox 与拉取断点。
- 领域对象：
  - `ProviderEventChannel` — `contexts/billing/src/domain/billing.types.ts`

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 同一通道事件只处理一次 | db | provider_events PRIMARY KEY (channel, event_id) |
| processed_at 与 outcome 同生同死；error 只在 failed | db | provider_events CHECK |

### Entitlement

- 根：`entitlements`；成员表：`entitlements`、`entitlement_grants`
- 当前生效档位的投影与人工授予。
- 领域对象：
  - `resolveEntitlement` — `contexts/billing/src/domain/entitlement.ts`
  - `SessionEntitlement` — `contexts/users/src/domain/user.types.ts`：经 SessionRpc 下发的契约

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 每用户至多一行权益 | db | entitlements PRIMARY KEY (user_id) |
| 多来源并存取 rank 最高、同档取截止最晚 | domain | resolveEntitlement |
| version 为正且每次重算 +1 | db | entitlements CHECK；递增由处理器条件写（后续票） |
| 授予结束晚于开始、理由 ≤ 200 字 | db | entitlement_grants CHECK |

### AllowanceGrant

- 根：`allowance_grants`；成员表：`allowance_grants`
- 起步额度与入金加赠的发放记录，每个 `(user_id, kind)` 终身一次。
- 领域对象：
  - `allowanceGrant` — `contexts/billing/src/domain/allowanceGrant.ts`：金额 / 到期规则、入金判据 `hasHlDeposit`
  - `claimStarterAllowance / claimStarterDepositBonus` — `contexts/billing/src/application/claimStarterAllowance.ts`：幂等领取：已领回原记录

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 每用户至多一行 starter、一行 starter_deposit_bonus（终身一次） | db | allowance_grants_one_starter / allowance_grants_one_starter_deposit_bonus 部分唯一索引 |
| 重复领取回原记录、不建新行，到期时刻不变；同一幂等键重试仍认作本次发放（created = true） | sql | `insertIfAbsent`：ON CONFLICT DO NOTHING + 回读 |
| 金额为正的十进制串；到期晚于生效 | db | allowance_grants CHECK |
| 金额 ≤ $1（每个刷号地址的成本），覆盖越界回落 $0.5 | domain | `starterAllowanceAmount` |
| 加赠只在 starter 窗口内、master 有过 HL 入金时发；金额与到期跟 starter | domain | `claimStarterDepositBonus` + `hasHlDeposit` + `newStarterDepositBonusGrant` |

保证方：`db` = 约束 / 索引 / 触发器；`sql` = 仓储里的条件写或 batch；`domain` = 领域代码；`external` = 链上等外部权威。

## 表结构

### `allowance_grants` — 模型额度发放

Bot 托管模型的**起步额度**发放账本（ADR-0239 §7，SIGLA-1947）：`starter` = 首次用托管时领；`starter_deposit_bonus` = 7 天窗口内 master 在 HL 有过入金时补发的等额加赠。只记发放，消耗（额度桶 / FEFO）在 BotOwner DO。放 BILLING_DB 而非 DO：硬删清空 DO 后不能重领。

聚合：AllowanceGrant · 主键：(grant_id) · 引入：0001

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `grant_id` | TEXT | PK · CHECK(length(grant_id) = 26) | ULID，= 领取请求的幂等键（BotOwner DO 生成，`allowance_claims.request_id`）；DO 据它建额度桶（`<kind>:<grant_id>`）。 | 0001 |
| `user_id` | TEXT | NOT NULL | 受益用户。 | 0001 |
| `kind` | TEXT | NOT NULL · CHECK(length(kind) BETWEEN 1 AND 64 AND kind NOT GLOB '*[^a-z_]*') | 发放种类：`starter` / `starter_deposit_bonus`；运营活动可另发新 kind（只校形状）。 | 0001 |
| `amount_usd` | TEXT | NOT NULL · CHECK(amount_usd GLOB '[0-9]*' AND amount_usd NOT GLOB '*[^0-9.]*' AND amount_usd NOT GLOB '*.*.*' AND amount_usd NOT GLOB '*.' AND CAST(amount_usd AS REAL) > 0) | 金额（USD 十进制串）。`starter` = billing 常量 `STARTER_ALLOWANCE_USD`（$0.5），bot KV `hosted.starterAllowanceMicroUsd` 可覆盖、超 $1 上限回落；加赠 = 同一用户 `starter` 的金额。 | 0001 |
| `currency` | TEXT | NOT NULL · CHECK(currency IN ('USD')) | 恒 `USD`。 | 0001 |
| `starts_at` | TEXT | NOT NULL | 发放时刻（= 生效）。 | 0001 |
| `expires_at` | TEXT | NOT NULL | 到期：`starter` = 发放起 7 天；加赠 = 同一用户 `starter` 的到期。 | 0001 |
| `created_at` | TEXT | NOT NULL | 建行时刻。 | 0001 |

表级 CHECK：`expires_at > starts_at`

索引：
- UNIQUE allowance_grants_one_starter (user_id, kind) WHERE kind = 'starter'
- UNIQUE allowance_grants_one_starter_deposit_bonus (user_id, kind) WHERE kind = 'starter_deposit_bonus'
- allowance_grants_user (user_id, created_at)

### `billing_customers` — 计费客户

用户在各通道上的客户身份；首次进入付费流程时建行。

聚合：PlanSubscription · 主键：(user_id) · 引入：0001

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `user_id` | TEXT | PK | USER_DB users.user_id。 | 0001 |
| `stripe_customer_id` | TEXT | UQ · CHECK(stripe_customer_id IS NULL OR length(stripe_customer_id) BETWEEN 1 AND 128) | Stripe customer id；首次 Checkout 前为 NULL。 | 0001 |
| `apple_app_account_token` | TEXT | UQ · NOT NULL · CHECK(length(apple_app_account_token) = 36 AND substr(apple_app_account_token, 9, 1) = '-' AND substr(apple_app_account_token, 14, 1) = '-' AND substr(apple_app_account_token, 19, 1) = '-' AND substr(apple_app_account_token, 24, 1) = '-' AND replace(apple_app_account_token, '-', '') NOT GLOB '*[^0-9a-f]*' AND length(replace(apple_app_account_token, '-', '')) = 32) | 我方生成的小写 UUID，交给 StoreKit 作 appAccountToken；Apple 通知原样带回，用来把交易对到 user_id。 | 0001 |
| `stripe_email` | TEXT | CHECK(stripe_email IS NULL OR length(stripe_email) BETWEEN 3 AND 320) | Stripe Checkout 收集的收据邮箱；只做对账展示。 | 0001 |
| `created_at` | TEXT | NOT NULL | 建行时刻。 | 0001 |
| `updated_at` | TEXT | NOT NULL | 最后修改时刻。 | 0001 |

索引：
- UNIQUE (约束) (apple_app_account_token)
- UNIQUE (约束) (stripe_customer_id)

### `crypto_orders` — 加密预付订单

一次 HL L1 USDC 转账收款的待付单；按付款人命中链上转账，实收足额即入账 credited。

聚合：CryptoOrder · 主键：(order_id) · 引入：0001

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `order_id` | TEXT | PK | ULID。 | 0001 |
| `user_id` | TEXT | NOT NULL | 下单用户。 | 0001 |
| `operation_id` | TEXT | NOT NULL · CHECK(length(operation_id) = 26) | 客户端生成的 ULID 幂等键（约定 9，kernel IdempotentCommand）；同一用户同一键只建一张单，重放读首次那行作回执。0007 之前的存量行回填为 order_id。 | 0001 |
| `price_id` | TEXT | FK→prices.price_id · NOT NULL | 所买价格（crypto 通道）。 | 0001 |
| `network` | TEXT | NOT NULL · CHECK(network IN ('mainnet','testnet')) | HL 网络：staging 收 testnet，production 收 mainnet。 | 0001 |
| `asset` | TEXT | NOT NULL · CHECK(asset IN ('USDC')) | v1 只收 USDC。 | 0001 |
| `pay_from_address` | TEXT | NOT NULL · CHECK(length(pay_from_address) = 42 AND substr(pay_from_address, 1, 2) = '0x' AND substr(pay_from_address, 3) NOT GLOB '*[^0-9a-f]*') | 付款地址 = 下单时 users.wallet_address（小写）。 | 0001 |
| `pay_to_address` | TEXT | NOT NULL · CHECK(length(pay_to_address) = 42 AND substr(pay_to_address, 1, 2) = '0x' AND substr(pay_to_address, 3) NOT GLOB '*[^0-9a-f]*') | 我方收款地址（小写）。 | 0001 |
| `expected_amount` | TEXT | NOT NULL · CHECK(expected_amount GLOB '[0-9]*' AND expected_amount NOT GLOB '*[^0-9.]*' AND expected_amount NOT GLOB '*.*.*' AND expected_amount NOT GLOB '*.') | cryptoExpectedAmount(标价)：标价本身，≤ 6 位小数（HL usdSend 截断第 7 位起，SIGLA-1932 spike）；无随机尾数（ADR-0236 修订 4′）。 | 0001 |
| `status` | TEXT | NOT NULL · CHECK(status IN ('pending','paid','credited','underpaid','expired','canceled')) | pending →（实收 ≥ 应付）credited；实收不足 underpaid（终态）；过期 expired（晚到款仍可 expired → credited）；同用户同网络再下单时旧 pending → canceled。paid 只是值域保留，入账在同一 batch 直达 credited。 | 0001 |
| `created_at` | TEXT | NOT NULL | 下单时刻。 | 0001 |
| `expires_at` | TEXT | NOT NULL | created_at + 30 分钟；转账晚于 expires_at + 10 分钟算晚到款（照样入账，事件记 transfer.credited_late）。 | 0001 |
| `paid_tx_hash` | TEXT | CHECK(paid_tx_hash IS NULL OR ( length(paid_tx_hash) = 66 AND substr(paid_tx_hash, 1, 2) = '0x' AND substr(paid_tx_hash, 3) NOT GLOB '*[^0-9a-f]*' )) | 命中的链上转账 hash（小写 0x+64 hex）；全表唯一。 | 0001 |
| `paid_amount` | TEXT | CHECK(paid_amount IS NULL OR ( paid_amount GLOB '[0-9]*' AND paid_amount NOT GLOB '*[^0-9.]*' AND paid_amount NOT GLOB '*.*.*' AND paid_amount NOT GLOB '*.' )) | 实收 = 账本行金额 − 转账费（新收款地址首笔扣 1 USDC）。 | 0001 |
| `paid_at` | TEXT |  | 链上转账时刻。 | 0001 |
| `credited_subscription_id` | TEXT | FK→plan_subscriptions.subscription_id | 入账后新建（purchase / upgrade）或延长（renewal）的付费订阅。 | 0001 |
| `credited_at` | TEXT |  | 入账时刻。 | 0001 |

表级 CHECK：`expires_at > created_at`；`(status IN ('paid','credited','underpaid')) = (paid_tx_hash IS NOT NULL AND paid_amount IS NOT NULL AND paid_at IS NOT NULL)`；`paid_tx_hash IS NOT NULL OR (paid_amount IS NULL AND paid_at IS NULL)`；`(status = 'credited') = (credited_subscription_id IS NOT NULL AND credited_at IS NOT NULL)`；`credited_subscription_id IS NOT NULL OR credited_at IS NULL`

索引：
- UNIQUE (约束) (user_id, operation_id)
- UNIQUE crypto_orders_one_pending (user_id, network) WHERE status = 'pending'
- UNIQUE crypto_orders_paid_tx (paid_tx_hash) WHERE paid_tx_hash IS NOT NULL
- crypto_orders_status_expires (status, expires_at)
- crypto_orders_user_match (user_id, network, status, created_at)

### `entitlement_grants` — 运维授予

不经通道的人工权益；永久保留，撤销只置 revoked_at。

聚合：Entitlement · 主键：(grant_id) · 引入：0001

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `grant_id` | TEXT | PK | ULID。 | 0001 |
| `user_id` | TEXT | NOT NULL | 受益用户。 | 0001 |
| `plan_key` | TEXT | FK→plans.plan_key · NOT NULL | 授予档位。 | 0001 |
| `starts_at` | TEXT | NOT NULL | 生效时刻。 | 0001 |
| `ends_at` | TEXT |  | 结束时刻；NULL = 不限期。 | 0001 |
| `reason` | TEXT | NOT NULL · CHECK(length(reason) BETWEEN 1 AND 200) | 授予理由（≤ 200 字）。 | 0001 |
| `granted_by` | TEXT | NOT NULL · CHECK(length(granted_by) BETWEEN 1 AND 128) | 执行人（运维标识）。 | 0001 |
| `revoked_at` | TEXT |  | 撤销时刻；NULL = 未撤销。 | 0001 |
| `created_at` | TEXT | NOT NULL | 建行时刻。 | 0001 |

表级 CHECK：`ends_at IS NULL OR ends_at > starts_at`

索引：
- entitlement_grants_user_ends (user_id, ends_at)

### `entitlements` — 权益

每用户当前生效档位的投影，由 resolveEntitlement 重算；没行 = free。SessionRpc.verifySession 每次读它 + 该档位的 plan_features 装进 `VerifiedSession.entitlement`（`readSessionEntitlement`，SIGLA-1950）。

聚合：Entitlement · 主键：(user_id) · 引入：0001

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `user_id` | TEXT | PK | 用户（每人至多一行）。 | 0001 |
| `plan_key` | TEXT | FK→plans.plan_key · NOT NULL | 生效档位。 | 0001 |
| `source` | TEXT | NOT NULL · CHECK(source IN ('subscription','grant')) | 来自付费订阅还是授予。 | 0001 |
| `source_id` | TEXT | NOT NULL | subscription_id 或 grant_id。 | 0001 |
| `access_until` | TEXT |  | 生效截止；NULL = 不限期授予。 | 0001 |
| `version` | INTEGER | NOT NULL · CHECK(version > 0) | 每次重算 +1；随 SessionRpc 下发（没行时按 free、version 0），DO 据此失效缓存。 | 0001 |
| `computed_at` | TEXT | NOT NULL | 最后重算时刻。 | 0001 |

### `features` — 权益键

可被限额或开关的功能清单；加一项 = 一条 INSERT + 每档一行 plan_features。

聚合：PlanCatalog · 主键：(feature_key) · 引入：0001

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `feature_key` | TEXT | PK · CHECK(length(feature_key) BETWEEN 1 AND 64 AND feature_key NOT GLOB '*[^a-z_.]*') | 点分键，如 `bot.routines.max`；托管两项 `bot.platform_allowance_daily`（0004 从 `bot.model_allowance_daily` 改名，ADR-0255 §1）/ `bot.hosted_premium_model` 见 0003（ADR-0239 §6）。云电脑 flag `bot.computer` 见 0005（ADR-0257 §5）。自加 MCP server 数 limit `bot.custom_mcp_servers.max` 见 0006（ADR-0298 §5）。 | 0001 |
| `kind` | TEXT | NOT NULL · CHECK(kind IN ('limit','flag')) | limit = 数量上限；flag = 开关。 | 0001 |
| `enforced_by` | TEXT | NOT NULL · CHECK(enforced_by IN ('bot','strategy','server','social')) | 谁计数、谁拦截（billing 只下发档位，不集中计量）。 | 0001 |
| `description` | TEXT | NOT NULL · CHECK(length(description) BETWEEN 1 AND 200) | 给运维与字典读的说明。 | 0001 |

### `plan_features` — 档位额度

每档每个权益键的取值。free 行等于现有代码常量；pro / max 是占位，定价票再改。

聚合：PlanCatalog · 主键：(plan_key, feature_key) · 引入：0001

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `plan_key` | TEXT | PK · FK→plans.plan_key | 档位。 | 0001 |
| `feature_key` | TEXT | PK · FK→features.feature_key | 权益键。 | 0001 |
| `value` | INTEGER | CHECK(value IS NULL OR value >= 0) | limit：数量，NULL = 不限；flag：0 / 1（触发器 plan_features_flag_value_* 守）。 | 0001 |

触发器：
```sql
CREATE TRIGGER plan_features_flag_value_insert BEFORE INSERT ON plan_features
WHEN (SELECT kind FROM features WHERE feature_key = NEW.feature_key) = 'flag'
  AND (NEW.value IS NULL OR NEW.value NOT IN (0,1))
BEGIN
  SELECT RAISE(ABORT, 'plan_features: flag value must be 0 or 1');
END
```
```sql
CREATE TRIGGER plan_features_flag_value_update BEFORE UPDATE OF value, feature_key ON plan_features
WHEN (SELECT kind FROM features WHERE feature_key = NEW.feature_key) = 'flag'
  AND (NEW.value IS NULL OR NEW.value NOT IN (0,1))
BEGIN
  SELECT RAISE(ABORT, 'plan_features: flag value must be 0 or 1');
END
```

### `plan_subscriptions` — 付费订阅

一条通道上的一段可续期访问。法币侧是 Stripe / Apple 状态的投影，加密侧本库是权威。

聚合：PlanSubscription · 主键：(subscription_id) · 引入：0001

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `subscription_id` | TEXT | PK | ULID。 | 0001 |
| `user_id` | TEXT | NOT NULL | 订阅者（USER_DB user_id）。 | 0001 |
| `plan_key` | TEXT | FK→prices.plan_key · NOT NULL | 当前档位；Apple DID_CHANGE_RENEWAL_PREF 改它。 | 0001 |
| `price_id` | TEXT | FK→prices.price_id · NOT NULL | 当前价格；与 plan_key / channel / provider_mode 一致（复合外键）。 | 0001 |
| `channel` | TEXT | FK→prices.channel · NOT NULL · CHECK(channel IN ('stripe','apple','crypto')) | 收款通道。 | 0001 |
| `provider_ref` | TEXT | CHECK(provider_ref IS NULL OR length(provider_ref) BETWEEN 1 AND 128) | Stripe subscription id / Apple originalTransactionId；crypto 恒 NULL。 | 0001 |
| `provider_mode` | TEXT | FK→prices.provider_mode · NOT NULL · CHECK(provider_mode IN ('live','sandbox')) | live / sandbox。 | 0001 |
| `status` | TEXT | NOT NULL · CHECK(status IN ('active','past_due','grace','expired','revoked')) | mapStripeStatus / mapAppleNotification 的结果；active / past_due / grace 仍给访问。 | 0001 |
| `auto_renew` | INTEGER | NOT NULL · CHECK(auto_renew IN (0,1)) | Stripe cancel_at_period_end / Apple DID_CHANGE_RENEWAL_STATUS；crypto 恒 0。 | 0001 |
| `current_period_start` | TEXT | NOT NULL | 当期开始。 | 0001 |
| `current_period_end` | TEXT | NOT NULL | 当期末；续订 / 加密续买向后推。 | 0001 |
| `access_until` | TEXT | NOT NULL | 访问截止 = accessUntil(当期末, grace_days)；权益判定只看它与 status。 | 0001 |
| `canceled_at` | TEXT |  | 用户关闭自动续费的时刻；期内仍有访问。 | 0001 |
| `ended_at` | TEXT |  | 订阅彻底结束的时刻（到期 / 撤销 / 注销编排置时）；NULL = 未结束。 | 0001 |
| `revoked_at` | TEXT |  | 全额退款 / 拒付 / Apple REVOKE 的时刻；与 status = revoked 同生同死。 | 0001 |
| `source_updated_at` | TEXT | NOT NULL | 通道侧该状态的时间；新事件不比它新则记 ignored，防乱序回退。 | 0001 |
| `created_at` | TEXT | NOT NULL | 建行时刻。 | 0001 |
| `updated_at` | TEXT | NOT NULL | 最后修改时刻。 | 0001 |

表级 CHECK：`current_period_end > current_period_start`；`access_until >= current_period_start`；`(channel = 'crypto') = (provider_ref IS NULL)`；`channel <> 'crypto' OR auto_renew = 0`；`(status = 'revoked') = (revoked_at IS NOT NULL)`

索引：
- plan_subscriptions_live_access_until (access_until) WHERE status IN ('active','past_due','grace')
- UNIQUE plan_subscriptions_one_crypto (user_id, channel, provider_mode) WHERE channel = 'crypto' AND status NOT IN ('expired','revoked') AND ended_at IS NULL
- UNIQUE plan_subscriptions_provider_ref (channel, provider_ref, provider_mode) WHERE provider_ref IS NOT NULL
- plan_subscriptions_user_status (user_id, status)

### `plans` — 档位

会增长的档位参照表；rank 决定多来源并存时取哪档，grace_days 是法币扣款失败后保留访问的天数。种子 free / pro / max。

聚合：PlanCatalog · 主键：(plan_key) · 引入：0001

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `plan_key` | TEXT | PK · CHECK(length(plan_key) BETWEEN 1 AND 32 AND plan_key NOT GLOB '*[^a-z_]*') | 档位键，小写字母与下划线；`free` 必须存在（没有 entitlements 行的用户即 free）。 | 0001 |
| `name` | TEXT | NOT NULL · CHECK(length(name) BETWEEN 1 AND 40) | 展示名。 | 0001 |
| `rank` | INTEGER | UQ · NOT NULL · CHECK(rank >= 0) | 越大越高，全表唯一；resolveEntitlement 据此取最高档。 | 0001 |
| `is_public` | INTEGER | NOT NULL · DEFAULT 1 · CHECK(is_public IN (0,1)) | 1 = 出现在付费墙；0 = 只能运维授予。 | 0001 |
| `grace_days` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(grace_days >= 0) | 法币通道扣款失败后 access_until 在当期末上加的天数；加密预付不用它（无宽限）。 | 0001 |
| `created_at` | TEXT | NOT NULL | 迁移 / 运维插入时刻。 | 0001 |
| `retired_at` | TEXT |  | 下架时刻；NULL = 在售。下架不影响已有订阅。 | 0001 |

索引：
- UNIQUE (约束) (rank)

种子行：`[{"plan_key":"free","name":"Free","rank":0,"is_public":1,"grace_days":0,"created_at":"2026-11-19T15:26:25.631Z","retired_at":null},{"plan_key":"pro","name":"Pro","rank":10,"is_public":1,"grace_days":7,"created_at":"2026-11-19T15:26:25.631Z","retired_at":null},{"plan_key":"max","name":"Max","rank":20,"is_public":1,"grace_days":7,"created_at":"2026-11-19T15:26:25.631Z","retired_at":null}]`

### `prices` — 价格

某档在某通道 / 模式下的一个标价；本票不种价格行。

聚合：PlanCatalog · 主键：(price_id) · 引入：0001

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `price_id` | TEXT | PK | ULID。 | 0001 |
| `plan_key` | TEXT | FK→plans.plan_key · NOT NULL | 所售档位。 | 0001 |
| `channel` | TEXT | NOT NULL · CHECK(channel IN ('stripe','apple','crypto')) | 收款通道。 | 0001 |
| `provider_ref` | TEXT | CHECK(provider_ref IS NULL OR length(provider_ref) BETWEEN 1 AND 128) | Stripe price id / Apple productId；crypto 恒 NULL。 | 0001 |
| `interval` | TEXT | NOT NULL · CHECK(interval IN ('month','year')) | 计费周期单位。 | 0001 |
| `interval_count` | INTEGER | NOT NULL · DEFAULT 1 · CHECK(interval_count > 0) | 周期数；加密预付 1 / 3 / 12 个月即 month × 1 / 3 / 12。 | 0001 |
| `amount` | TEXT | NOT NULL · CHECK(amount GLOB '[0-9]*' AND amount NOT GLOB '*[^0-9.]*' AND amount NOT GLOB '*.*.*' AND amount NOT GLOB '*.') | 标价十进制 TEXT；加密订单应付额由 cryptoExpectedAmount 在此基础上加尾数。 | 0001 |
| `currency` | TEXT | NOT NULL · CHECK(currency IN ('USD','USDC')) | 法币 USD；加密 USDC（CHECK 绑定通道）。 | 0001 |
| `active` | INTEGER | NOT NULL · DEFAULT 1 · CHECK(active IN (0,1)) | 0 = 不再售卖，已有订阅不受影响。 | 0001 |
| `provider_mode` | TEXT | NOT NULL · CHECK(provider_mode IN ('live','sandbox')) | live / sandbox；Apple Sandbox 收据（TestFlight）落到 sandbox 价格。 | 0001 |
| `created_at` | TEXT | NOT NULL | 插入时刻。 | 0001 |

表级 CHECK：`(channel = 'crypto') = (provider_ref IS NULL)`；`(channel = 'crypto') = (currency = 'USDC')`

索引：
- UNIQUE (约束) (price_id, plan_key, channel, provider_mode)
- UNIQUE prices_provider_ref (channel, provider_ref, provider_mode) WHERE provider_ref IS NOT NULL

### `provider_events` — 通道事件

所有通道事件的 inbox：先写这里再处理，PK 冲突即重放。保留 1 年。

聚合：ProviderEventInbox · 主键：(channel, event_id) · 引入：0001

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `channel` | TEXT | PK · CHECK(channel IN ('stripe','apple','crypto','reconcile','manual')) | stripe / apple / crypto，或 reconcile（对账差异）/ manual（运维授予、注销）。 | 0001 |
| `event_id` | TEXT | PK · CHECK(length(event_id) BETWEEN 1 AND 128) | 通道事件 id（Stripe event id / Apple notificationUUID / tx hash / 我方 ULID）。 | 0001 |
| `event_type` | TEXT | NOT NULL · CHECK(length(event_type) BETWEEN 1 AND 128) | 通道事件类型，如 invoice.paid、DID_RENEW、deactivate。 | 0001 |
| `payload_json` | TEXT | NOT NULL | 原始负载，只做审计，不查询。 | 0001 |
| `received_at` | TEXT | NOT NULL | 收到时刻。 | 0001 |
| `processed_at` | TEXT |  | 处理完成时刻；NULL = 待处理。 | 0001 |
| `outcome` | TEXT | CHECK(outcome IN ('applied','ignored','failed')) | applied / ignored（不比现状新、或映射为 ignore）/ failed；与 processed_at 同生同死。 | 0001 |
| `error` | TEXT | CHECK(error IS NULL OR length(error) <= 2000) | failed 时的错误摘要。 | 0001 |
| `subscription_id` | TEXT |  | 关联的付费订阅（不建外键：事件可能先于订阅到达）。 | 0001 |

表级 CHECK：`(processed_at IS NULL) = (outcome IS NULL)`；`error IS NULL OR outcome = 'failed'`

索引：
- provider_events_subscription (subscription_id, received_at)
- provider_events_unprocessed (processed_at) WHERE processed_at IS NULL

### `provider_sync_cursors` — 拉取断点

拉取型数据源（收款地址账本、每日对账）的断点，每源一行。

聚合：ProviderEventInbox · 主键：(source) · 引入：0001

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `source` | TEXT | PK · CHECK(length(source) BETWEEN 1 AND 64) | 数据源键，如 `hl-ledger:testnet:<收款地址>`（具体键由加密处理器票定）。 | 0001 |
| `cursor` | TEXT | NOT NULL | 上次处理到的位置（时间戳 / 游标，格式由源定）。 | 0001 |
| `updated_at` | TEXT | NOT NULL | 最后推进时刻。 | 0001 |

### `transactions` — 营收账本

一笔入账或退款；永久保留，不改不删。

聚合：RevenueLedger · 主键：(transaction_id) · 引入：0001

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `transaction_id` | TEXT | PK | ULID。 | 0001 |
| `user_id` | TEXT | NOT NULL | 付款人（USER_DB user_id）。 | 0001 |
| `subscription_id` | TEXT | FK→plan_subscriptions.subscription_id | 归属订阅；comp 等无订阅的为 NULL。 | 0001 |
| `channel` | TEXT | NOT NULL · CHECK(channel IN ('stripe','apple','crypto','manual')) | stripe / apple / crypto，或运维手工 manual。 | 0001 |
| `provider_txn_ref` | TEXT | CHECK(provider_txn_ref IS NULL OR length(provider_txn_ref) BETWEEN 1 AND 128) | Stripe invoice / charge id、Apple transactionId、链上 tx hash；manual 可空。同通道唯一。 | 0001 |
| `kind` | TEXT | NOT NULL · CHECK(kind IN ('purchase','renewal','upgrade','refund','chargeback','comp')) | purchase 首购 · renewal 续订 · upgrade 升级 · refund 退款 · chargeback 拒付 · comp 补偿。 | 0001 |
| `amount` | TEXT | NOT NULL · CHECK((amount GLOB '[0-9]*' OR amount GLOB '-[0-9]*') AND substr(amount, 2) NOT GLOB '*[^0-9.]*' AND amount NOT GLOB '*.*.*' AND amount NOT GLOB '*.') | 十进制 TEXT；退款 / 拒付为负，其余非负。部分退款只记账不撤销订阅。 | 0001 |
| `currency` | TEXT | NOT NULL · CHECK(currency GLOB '[A-Z][A-Z][A-Z]' OR currency GLOB '[A-Z][A-Z][A-Z][A-Z]') | 结算币种；Apple 可能是本地币种。 | 0001 |
| `period_start` | TEXT |  | 本笔覆盖的时段开始；退款等为 NULL。 | 0001 |
| `period_end` | TEXT |  | 本笔覆盖的时段结束。 | 0001 |
| `occurred_at` | TEXT | NOT NULL | 通道侧发生时刻。 | 0001 |
| `recorded_at` | TEXT | NOT NULL | 本库写入时刻。 | 0001 |
| `refunds_transaction_id` | TEXT | FK→transactions.transaction_id | 退款 / 拒付指回的原交易。 | 0001 |

表级 CHECK：`channel = 'manual' OR provider_txn_ref IS NOT NULL`；`(kind IN ('refund','chargeback')) = (amount GLOB '-*')`；`refunds_transaction_id IS NULL OR kind IN ('refund','chargeback')`；`period_start IS NULL OR period_end IS NULL OR period_end > period_start`

索引：
- UNIQUE transactions_provider_txn_ref (channel, provider_txn_ref) WHERE provider_txn_ref IS NOT NULL
- transactions_user_occurred (user_id, occurred_at DESC)

## 写路径

| 操作 | 写哪些表 | 原子性 | 文件 | 说明 |
|---|---|---|---|---|
| 0001 schema 与目录种子 | `plans` `features` `plan_features` | batch | `apps/server/migrations/billing/0001_baseline.sql` | 通道处理器、对账与注销编排（SIGLA-1925）后续实现，每条事件一个 db.batch。 |
| 0003 托管模型权益与 free 种子 | `features` `plan_features` | batch | `apps/server/migrations/billing/0001_baseline.sql` | SIGLA-1950：`bot.model_allowance_daily`（limit，micro-USD 整数）+ `bot.hosted_premium_model`（flag）；只种 free（$0.10 / 不开高档），pro / max 随定价票。0004 把额度键改名为 `bot.platform_allowance_daily`（SIGLA-2195 / ADR-0255）。 |
| 0004 平台额度更名 | `features` `plan_features` | batch | `apps/server/migrations/billing/0001_baseline.sql` | SIGLA-2195 / ADR-0255 §1：`bot.model_allowance_daily` → `bot.platform_allowance_daily`，值不变；平台额度口径扩到云电脑运行成本，`allowance_grants` 语义不变。 |
| 0005 云电脑权益 | `features` `plan_features` | batch | `apps/server/migrations/billing/0001_baseline.sql` | SIGLA-2196 / ADR-0257 §5：flag `bot.computer`（bot 执行，决定 `computer` 工具包是否可见）；free / pro / max 三档都 = 1（高档不比 free 少，ADR-0255 §5 规格不作权益）。server 先于 bot 发版。 |
| 0006 自加 MCP 权益 | `features` `plan_features` | batch | `apps/server/migrations/billing/0001_baseline.sql` | SIGLA-2405 / ADR-0298 §5：limit `bot.custom_mcp_servers.max`（bot 执行，按所有者 DO 的权益快照判档）；free = 1 / pro = 10 / max = 10，降档超额的 server 停用不删、升档自动恢复。server 先于 bot 发版。 |
| AllowanceGrantRepository.insertIfAbsent | `allowance_grants` | single | `contexts/billing/src/infrastructure/d1/allowanceGrantRepository.ts` | BotOwner DO 经 `SessionRpc.claimStarterAllowance` / `claimStarterDepositBonus` 触发；判「没资格」不落行 |
| 0007 加密订单匹配改按付款人 | `crypto_orders` | batch | `apps/server/migrations/billing/0001_baseline.sql` | SIGLA-1932 / ADR-0236 修订 4′ / 20：重建 crypto_orders，加 operation_id + UNIQUE (user_id, operation_id)，pending 唯一索引改 (user_id, network)；存量 operation_id 回填 order_id，同用户同网络多余 pending 置 canceled。 |
| CryptoPrepayStore.placeOrder | `crypto_orders` | batch | `contexts/billing/src/infrastructure/d1/cryptoPrepayStore.ts` | 下单：旧 pending → canceled + INSERT ON CONFLICT (user_id, operation_id) DO NOTHING；已有同键行时不取消任何单。 |
| CryptoPrepayStore.applyCredit | `provider_events` `plan_subscriptions` `transactions` `crypto_orders` `entitlements` | batch | `contexts/billing/src/infrastructure/d1/cryptoPrepayStore.ts` | 到账入账：首条 INSERT provider_events，主键冲突 = 并发重放、整批回滚。 |
| CryptoPrepayStore.applyUnderpaid | `provider_events` `transactions` `crypto_orders` | batch | `contexts/billing/src/infrastructure/d1/cryptoPrepayStore.ts` | 少付：记实收、订单 underpaid 终态，不碰订阅与权益。 |
| CryptoPrepayStore.recordIgnored | `provider_events` | single | `contexts/billing/src/infrastructure/d1/cryptoPrepayStore.ts` | 无匹配 / 付款人不是用户：outcome = ignored，ON CONFLICT DO NOTHING。 |
| CryptoPrepayStore.writeCursor | `provider_sync_cursors` | single | `contexts/billing/src/infrastructure/d1/cryptoPrepayStore.ts` | source = hl-ledger:<network>:<收款地址>，cursor = 已处理末条账本 time（ms）。 |
| CryptoPrepayStore.expirePending / purgeClosed | `crypto_orders` | single | `contexts/billing/src/infrastructure/d1/cryptoPrepayStore.ts` | */5 cron：pending 过期 → expired；expired / canceled 超 90 天删行。 |

## 跨库 / 链上引用（无外键）

- `billing_customers.user_id` ↔ USER_DB users.user_id：跨库无外键；注销编排归 SIGLA-1925。
- `plan_subscriptions.user_id` ↔ USER_DB users.user_id：跨库无外键；注销编排归 SIGLA-1925。
- `transactions.user_id` ↔ USER_DB users.user_id：跨库无外键；注销编排归 SIGLA-1925。
- `crypto_orders.user_id` ↔ USER_DB users.user_id：跨库无外键；注销编排归 SIGLA-1925。
- `entitlement_grants.user_id` ↔ USER_DB users.user_id：跨库无外键；注销编排归 SIGLA-1925。
- `entitlements.user_id` ↔ USER_DB users.user_id：跨库无外键；注销编排归 SIGLA-1925。
- `crypto_orders.pay_from_address` ↔ USER_DB users.wallet_address（下单时快照）：经 users /server 门读，不写 USER_DB SQL。
- `crypto_orders.paid_tx_hash` ↔ HL L1 USDC 转账：链上凭证；action 名与账本 info type 待核（ADR-0236）。
- `plan_subscriptions.provider_ref` ↔ Stripe subscription / Apple originalTransactionId：法币侧权威在通道，本库是投影。
- `billing_customers.stripe_customer_id` ↔ Stripe customer
- `entitlements.version` ↔ bot / strategy / social DO 的权益缓存：经 SessionRpc 下发，DO 按它失效缓存。
- `allowance_grants.user_id` ↔ USER_DB users.user_id：跨库无外键；加赠判据经它取 `users.wallet_address` 查 HL 账本。
- `allowance_grants.grant_id` ↔ BotOwner DO `allowance_buckets.source_ref` / `allowance_claims.grant_id`：DO 据回执建桶，消耗只在 DO。

## 保留与清理

- `plans`：永久；下架只置 retired_at。
- `features`：永久。
- `plan_features`：永久，随定价迁移修改。
- `prices`：永久；停售置 active = 0。
- `billing_customers`：永久（对账需要）；注销处置归 SIGLA-1925。
- `plan_subscriptions`：永久；注销时 ended_at 置时。
- `transactions`：永久，不改不删。
- `crypto_orders`：expired / canceled 在 expires_at 后 90 天由 server */5 cron 删除（maintainCryptoOrders）；其余永久。
- `provider_sync_cursors`：常驻，随数据源增删。
- `provider_events`：received_at 起 1 年后删除。清理 cron 归后续票。
- `entitlement_grants`：永久；撤销只置 revoked_at。
- `entitlements`：随重算增删；注销时删行。
- `allowance_grants`：永久（发放账本，同 entitlement_grants）；只插不改不删。

## 敏感度

| 字段 | 级别 | 说明 |
|---|---|---|
| `billing_customers.stripe_email` | personal |  |
| `billing_customers.apple_app_account_token` | internal | 只用于把 Apple 交易对到用户。 |
| `crypto_orders.pay_from_address` | personal | 链上公开，但与 user_id 关联后是个人数据。 |
| `provider_events.payload_json` | personal | 通道原始负载可能含邮箱 / 账单信息。 |
| `transactions.amount` | personal |  |

未列出的字段视为 internal。

## 业务流程

### 💳 Stripe 续订扣款成功

1. webhook invoice.paid 到达，INSERT provider_events；PK 冲突即重放，直接 200。
2. 同 batch：INSERT transactions(renewal)，UPDATE plan_subscriptions 推 current_period_end 与 access_until。（source_updated_at 不比现状新则 outcome = ignored。）
3. resolveEntitlement 重算，UPSERT entitlements 且 version + 1；UPDATE provider_events 置 processed_at / outcome。

### 🍎 Apple 退款

1. REFUND 通知按 originalTransactionId 找到 plan_subscriptions。
2. 同 batch：status = revoked、revoked_at、ended_at；INSERT transactions(refund, 负额, refunds_transaction_id)。
3. 重算 entitlements；若无其他来源则删行回落 free。

### 🪙 加密预付 3 个月

1. 下单：POST /api/user/v1/me/billing/crypto-orders（operationId 幂等）；同 batch 把旧 pending 置 canceled + INSERT crypto_orders(pending)，应付额 = 标价，30 分钟有效。
2. 用户从 master 钱包 usdSend / sendAsset 到收款地址（v1 壳内不签）。
3. */5 cron 拉收款地址账本（provider_sync_cursors 断点），按付款人 users.wallet_address 命中 pending 单（没有则 90 天内最近一张 expired）。
4. 同 batch：INSERT provider_events(crypto, tx hash)、新建 / 延长 / 换档 plan_subscriptions(crypto)、INSERT transactions(tx hash)、crypto_orders → credited、重算 entitlements（version +1）。

### 🎁 新人首次用托管模型领起步额度

1. BotOwner DO 首次需要托管额度 → `SessionRpc.claimStarterAllowance(userId, 覆盖金额)`。
2. 已有 starter 行 → 回原记录（created = false）；否则 INSERT … ON CONFLICT DO NOTHING，并发重复只落一行。（server 不可达时 DO 先用每日额度、1 分钟后再领。）
3. 7 天窗口内 DO 每 10 分钟至多问一次加赠：server 读 USER_DB 取 master → HL `userNonFundingLedgerUpdates` 判有过入金 → INSERT starter_deposit_bonus；判「否」只回 null 不落行。

## 设计要点

- **为什么单独一个库**：营收账本要永久保留、要按 user_id 跨用户对账，且与 USER_DB 的生命周期不同（注销后账本仍在）。分库后计费迁移不影响登录路径。
- **为什么 status 与 revoked_at 并存**：status 是五态状态机；revoked_at 记撤销事实供审计。CHECK 把二者绑成同一事实，不会出现矛盾行（约定 7）。
- **provider_mode 必须进列**：生产 App 也会收到 Apple Sandbox 收据（TestFlight），同一部署环境里 live 与 sandbox 数据并存。

## 关系图

```mermaid
erDiagram
  prices ||--o{ crypto_orders : "price_id"
  plan_subscriptions ||--o{ crypto_orders : "credited_subscription_id"
  plans ||--o{ entitlement_grants : "plan_key"
  plans ||--o{ entitlements : "plan_key"
  plans ||--o{ plan_features : "plan_key"
  features ||--o{ plan_features : "feature_key"
  prices ||--o{ plan_subscriptions : "plan_key"
  prices ||--o{ plan_subscriptions : "price_id"
  prices ||--o{ plan_subscriptions : "channel"
  prices ||--o{ plan_subscriptions : "provider_mode"
  plans ||--o{ prices : "plan_key"
  plan_subscriptions ||--o{ transactions : "subscription_id"
  transactions ||--o{ transactions : "refunds_transaction_id"
  provider_events ||..o{ plan_subscriptions : "subscription_id"
  entitlements ||..o{ plan_subscriptions : "source_id"
  entitlements ||..o{ entitlement_grants : "source_id"
  allowance_grants {
    TEXT grant_id PK
    TEXT user_id
    TEXT kind
    TEXT amount_usd
    TEXT currency
    TEXT starts_at
    TEXT expires_at
    TEXT created_at
  }
  billing_customers {
    TEXT user_id PK
    TEXT stripe_customer_id UK
    TEXT apple_app_account_token UK
    TEXT stripe_email
    TEXT created_at
    TEXT updated_at
  }
  crypto_orders {
    TEXT order_id PK
    TEXT user_id
    TEXT operation_id
    TEXT price_id FK
    TEXT network
    TEXT asset
    TEXT pay_from_address
    TEXT pay_to_address
    TEXT expected_amount
    TEXT status
    TEXT created_at
    TEXT expires_at
    TEXT paid_tx_hash
    TEXT paid_amount
    TEXT paid_at
    TEXT credited_subscription_id FK
    TEXT credited_at
  }
  entitlement_grants {
    TEXT grant_id PK
    TEXT user_id
    TEXT plan_key FK
    TEXT starts_at
    TEXT ends_at
    TEXT reason
    TEXT granted_by
    TEXT revoked_at
    TEXT created_at
  }
  entitlements {
    TEXT user_id PK
    TEXT plan_key FK
    TEXT source
    TEXT source_id
    TEXT access_until
    INTEGER version
    TEXT computed_at
  }
  features {
    TEXT feature_key PK
    TEXT kind
    TEXT enforced_by
    TEXT description
  }
  plan_features {
    TEXT plan_key PK
    TEXT feature_key PK
    INTEGER value
  }
  plan_subscriptions {
    TEXT subscription_id PK
    TEXT user_id
    TEXT plan_key FK
    TEXT price_id FK
    TEXT channel FK
    TEXT provider_ref
    TEXT provider_mode FK
    TEXT status
    INTEGER auto_renew
    TEXT current_period_start
    TEXT current_period_end
    TEXT access_until
    TEXT canceled_at
    TEXT ended_at
    TEXT revoked_at
    TEXT source_updated_at
    TEXT created_at
    TEXT updated_at
  }
  plans {
    TEXT plan_key PK
    TEXT name
    INTEGER rank UK
    INTEGER is_public
    INTEGER grace_days
    TEXT created_at
    TEXT retired_at
  }
  prices {
    TEXT price_id PK
    TEXT plan_key FK
    TEXT channel
    TEXT provider_ref
    TEXT interval
    INTEGER interval_count
    TEXT amount
    TEXT currency
    INTEGER active
    TEXT provider_mode
    TEXT created_at
  }
  provider_events {
    TEXT channel PK
    TEXT event_id PK
    TEXT event_type
    TEXT payload_json
    TEXT received_at
    TEXT processed_at
    TEXT outcome
    TEXT error
    TEXT subscription_id
  }
  provider_sync_cursors {
    TEXT source PK
    TEXT cursor
    TEXT updated_at
  }
  transactions {
    TEXT transaction_id PK
    TEXT user_id
    TEXT subscription_id FK
    TEXT channel
    TEXT provider_txn_ref
    TEXT kind
    TEXT amount
    TEXT currency
    TEXT period_start
    TEXT period_end
    TEXT occurred_at
    TEXT recorded_at
    TEXT refunds_transaction_id FK
  }
```
