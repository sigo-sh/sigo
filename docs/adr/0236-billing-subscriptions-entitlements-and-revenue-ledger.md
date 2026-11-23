---
status: accepted
date: 2026-11-03
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 0236. 订阅与计费：档位、权益、付费订阅与营收账本

Date: 2026-11-03

## Status

Accepted（SIGLA-1923，2026-11-02 产品会话及同日全存储评审 v2）。本票只交付数据模型、存储与 domain 纯函数；通道处理器、接口、对账 cron、DO 读权益与 UI 另行实现。

决策 3 被 [ADR-0239](./0239-bot-hosted-model-and-model-allowance.md) 推翻（默认托管模型 + 模型额度，BYOK 退为进阶）；决策 7 被其修订（「不做试用」只指付费订阅的试用期，不含模型额度）。

## Context

Sigla 转 SaaS：用户付费订阅 Bot / 策略 / 社交的功能额度（权益）。收款通道三条——Apple 订阅（iOS 壳内唯一通道）、Stripe（web / 桌面，法币）、加密货币（web / 桌面，HL L1 USDC 预付时段）。

依据 [ADR-0080](./0080-user-data-d1-foundation-and-worker-runtime.md)（D1 约定）、[ADR-0083](./0083-apps-server-standalone-hono-cross-origin-api.md)（server 永不是金融状态权威）、[ADR-0189](./0189-mobile-user-foundation-stable-identity-and-social-profile.md)（user_id 是唯一身份锚）、[ADR-0232](./0232-product-positioning-personal-trading-agent-chat-first.md)（产品定位）、[`docs/data/CONVENTIONS.md`](../data/CONVENTIONS.md)（SIGLA-1926 数据约定）。

ADR-0083 边界：BILLING_DB 是 Sigla **自己的营收账本**，不是用户在 HL 的金融状态。法币侧权威在 Stripe / Apple，本库是投影 + 对账；加密侧本库是权威，链上 tx 是凭证。

## Decision

1. **分库**：新建 D1 `BILLING_DB`，归新建 `contexts/billing`（`.` + `/server` 门）。USER_DB 不动；跨库引用 `user_id` 无外键。
2. **三档** `free` / `pro` / `max`，档位与权益键都是参照表。首批权益键 7 个；`free` 种子 = 现有代码常量（Routine 20、检索 30/日、推送 30/日、回测 100/日、部署 10、群 1、频道关）；`pro` / `max` 为占位，定价票再改。
3. **v1 保持 BYOK**：托管模型额度不做付费权益；`features` 加一行即可留位。
4. **加密支付走 HL L1 USDC 转账**：按 `users.wallet_address` 匹配发送方 + 微量随机尾数（`cryptoExpectedAmount`）；预付 1 / 3 / 12 个月，不自动续费。⚠️ **待核**（实现票先查官方文档，结论附 URL）：转账 action 名称与字段、能否由设备 agent 签还是必须 master 签、收款地址账本查询用哪个 info type、USDC 转账金额精度上限（尾数当前取 6 位小数）。参考入口：<https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint>、<https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint>。
5. **iOS 壳内只有 Apple IAP**（App Store Review Guidelines 3.1.1）；Apple 订阅服务端验签。
6. **Stripe 走托管 Checkout + Customer Portal**，不自建支付表单。
7. **不做试用**；**优惠码只用 Stripe / Apple 原生**，加密通道 v1 无优惠。
8. **法币全额退款 / 拒付 / Apple REVOKE 立即 `revoked`**；部分退款只记账。
9. **宽限** `plans.grace_days = 7`（pro / max）；加密预付无宽限。
10. **加密预付期内升级按剩余价值折算**：`prorateCryptoUpgrade` 把旧档剩余天数 × 旧日价折成新档日价下的整天数，向下取整，全程 BigNumber。
11. **多通道同时有效取档位最高**（`plans.rank`）；同档取截止更晚者。签名为 `resolveEntitlement(subscriptions, grants, plans, now)`：比票面多一个 `plans`（档位 rank 表），因为取最高档必须知道 rank。
12. **金额 TEXT 十进制 + `currency`**，库内 CHECK 十进制形状，代码全程 BigNumber。
13. **权益下发走 server 现有 `SessionRpc`**：`VerifiedSession.entitlement = { planKey, accessUntil, version }`（`@sigla/users/server` 的 `SessionEntitlement`），DO 按 `version` 失效缓存，计数仍由各 DO 自己做。本票只改类型并留装配位。
14. **不做**：组织 / 席位、自建发票与税务、用量计量集中化。
15. **环境轴命名**：支付通道模式列叫 `provider_mode`（`live` / `sandbox`），不叫 `environment`；`crypto_orders.network` 是 HL 网络轴（`mainnet` / `testnet`），保留。生产 App 也会收到 Sandbox 收据（TestFlight），故 `provider_mode` 必须进列。
16. **命名去歧义**：付费订阅表叫 `plan_subscriptions`，CONTEXT 词条「付费订阅（Plan Subscription）」；_Avoid_ 裸 subscription（与推送订阅、WS 订阅撞名）。
17. **ID 一律 ULID**（kernel `newUlid()`）；唯一例外 `billing_customers.apple_app_account_token`，Apple 要求 UUID。
18. **注销处置**（编排归 SIGLA-1925）：Stripe 订阅立即取消不退款；Apple 无法代取消，只记事件；加密预付不退；`entitlements` 删行、`plan_subscriptions.ended_at` 置时；账本永久保留。记 `provider_events(channel='manual', event_type='deactivate')`。
19. **推送种类 `billing`** 由 SIGLA-1924 的 `push_kinds` 提供，本票不写 NOTIFICATION_DB 迁移。

## 相对票面的实现偏差

- 加密「每用户每 provider_mode 一条」的部分唯一索引，谓词由票面的 `status <> 'expired'` 改为 `status NOT IN ('expired','revoked') AND ended_at IS NULL`：照票面写，被撤销或经注销编排置了 `ended_at` 的加密订阅会永久占名额，用户再也买不了加密预付。
- 法币价格行必须带 `provider_ref`（`(channel = 'crypto') = (provider_ref IS NULL)`）：法币价格离开外部 product / price id 无法下单，不允许无引用的草稿行。

## 数据约定的已接受例外

登记在 [`docs/data/CONVENTIONS.md`](../data/CONVENTIONS.md)「已接受例外与存量债」：

- **约定 7**：`plan_subscriptions` 的 `status = 'revoked'` 与 `revoked_at` 并存。`revoked_at` 是审计要用的时刻，CHECK `(status = 'revoked') = (revoked_at IS NOT NULL)` 把两列绑成同一事实，不会出现矛盾行。
- **约定 6**：`channel`（`prices` / `plan_subscriptions` / `transactions` / `provider_events`）与 `features.enforced_by` 用 CHECK。新增收款通道本来就要写新的处理器、走一次迁移，届时重建表的成本可以接受。
- **约定 9**：本票不建写用例。加密下单的 `operation_id` 幂等回执，以及超过到账容忍期才到账的转账怎么处理，归加密通道处理器票 SIGLA-1932（已由下方「修订 2026-11-03」裁决、「落地记录 2026-11-17」交付）。

## 五层模型

| 层 | 表 | 回答 |
| --- | --- | --- |
| 目录 | `plans` · `features` · `plan_features` · `prices` | 有哪些档、每档多少额度、在哪条通道卖多少钱 |
| 客户与付费订阅 | `billing_customers` · `plan_subscriptions` | 谁在哪条通道上订了什么、访问到何时 |
| 账本与加密收款 | `transactions` · `crypto_orders` · `provider_sync_cursors` | 收了多少钱、退了多少、哪笔链上转账对哪张单 |
| 通道事件 | `provider_events` | 通道发来了什么、处理了没有 |
| 权益 | `entitlement_grants` · `entitlements` | 这个用户现在是哪一档 |

字段级语义、不变量与写路径见数据字典 [`docs/data/billing-db/billing-db.md`](../data/billing-db/billing-db.md)。

## 通道状态映射

每条处理 = 一个 `db.batch`。映射函数在 `contexts/billing/src/domain/providerStatus.ts`。

| 通道事件 | 动作 |
| -- | -- |
| Stripe `customer.subscription.created/updated` | upsert；`active→active`、`past_due/unpaid→past_due`、`canceled/incomplete_expired/paused→expired`；`incomplete` / `trialing` / 未知 → 不建订阅、记 ignored；`cancel_at_period_end→auto_renew=0` |
| Stripe `invoice.paid` | `transactions`(purchase/renewal) + 推 `current_period_end` |
| Stripe `charge.refunded`（全额）/ `charge.dispute.created` | `transactions`(refund/chargeback) + `revoked`；部分退款只记账 |
| Apple `SUBSCRIBED` / `DID_RENEW` / `OFFER_REDEEMED` | upsert（键 `originalTransactionId`）+ `transactions`（键 `transactionId`；首购 purchase、续订 renewal、`OFFER_REDEEMED`+`UPGRADE` 记 upgrade） |
| Apple `DID_CHANGE_RENEWAL_STATUS` | `auto_renew` |
| Apple `DID_FAIL_TO_RENEW`+`GRACE_PERIOD` | `grace` |
| Apple `DID_FAIL_TO_RENEW`（无宽限） | `past_due`，访问截止不延长 |
| Apple `EXPIRED` / `GRACE_PERIOD_EXPIRED` | `expired` |
| Apple `REFUND` / `REVOKE` | `revoked` + 负向 `transactions` |
| Apple `DID_CHANGE_RENEWAL_PREF` | 改 `plan_key` / `price_id` |
| Apple 其他类型 | 只记 inbox，不动订阅 |
| 链上转账命中 pending 订单 | batch：`crypto_orders` + `transactions` + `plan_subscriptions` + `entitlements` 重算 |
| 任一事件 | 先写 `provider_events`（PK 冲突 = 重放直接 200）；`source_updated_at` 不比现状新 → `ignored` |
| 每日对账 cron | 差异写 `provider_events(channel='reconcile')` 走同一处理 |
| 用户注销（SIGLA-1925 调用） | 决策 18；写 `provider_events(channel='manual', event_type='deactivate')` |

Stripe 状态值域：<https://docs.stripe.com/api/subscriptions/object#subscription_object-status>；Apple 通知类型：<https://developer.apple.com/documentation/appstoreservernotifications/notificationtype>。

## 保留与清理

`provider_events` 1 年 · `crypto_orders` 过期 / 取消 90 天 · `plan_subscriptions` / `transactions` / `entitlement_grants` 永久 · `entitlements` 随重算增删。清理 cron 随通道处理器票交付。

## 部署

staging = Stripe test + Apple Sandbox + HL testnet；production 各用正式。远端 D1（`sigla-billing-testnet` / `sigla-billing-mainnet`）与 `database_id` 由人工创建；本票交付本地绑定与 `wrangler.jsonc` 的 TODO 占位段，未绑定前计费接口应回 503。

## Consequences

- bot `CONTEXT.md` 的「配额」不再只是平台成本上限，上限值按档位下发；「免费层」从 _Avoid_ 中移出，改指 billing 的 `free` 档（不是平台模型额度）。
- 执行方（bot / strategy / social）后续改为读 `VerifiedSession.entitlement` 决定上限，KV `BOT_CONFIG.quota` 退为运维覆盖。
- 法币侧任何与 Stripe / Apple 的不一致以通道为准，由对账修正本库；加密侧以链上转账为凭证、本库为准。

## 修订 2026-11-03（SIGLA-1932 triage，加密预付通道裁决）

本节裁决 SIGLA-1923 review 转来的三个待决项，并修正决策 4 的匹配方式。BILLING_DB 远端库尚未创建，故一律改基线迁移 `0001_billing_foundation.sql`，不加 `0002`。

- **4′ 匹配方式改「每用户每网络一张 pending 单 + 按付款人匹配」**，取消微量随机尾数。付款人 `users.wallet_address` 与 `user_id` 一一对应，一张 pending 单即可无歧义命中；尾数只让用户抄一串难看的小数、抄错即少付。`crypto_orders` 的 pending 唯一索引改为 `(user_id, network) WHERE status = 'pending'`；新下单时既有 pending 单先置 `canceled`。`expected_amount` = 标价本身，`cryptoExpectedAmount` 的 nonce 参数与 `CRYPTO_AMOUNT_NONCE_*` 常量删除。金额比较：`paid_amount >= expected_amount` → `paid`（多付不退、不记溢出），否则 `underpaid`。
- **20 下单幂等（约定 9）**：`crypto_orders.operation_id TEXT NOT NULL` + `UNIQUE (user_id, operation_id)`。回执不另开列，订单行本身就是回执（`order_id` / `expected_amount` / `pay_to_address` / `expires_at`）；重放按 `(user_id, operation_id)` 读行返回 200，不再执行。
- **21 晚到款**：转账时间晚于 `expires_at` + `CRYPTO_PAYMENT_LATE_TOLERANCE_MINUTES` 且订单已 `expired` 时，允许 `expired → paid/credited`（CHECK 按 status 判到账三元组，离开 `expired` 态即合法，不改 CHECK）。匹配对象扩到付款人在 90 天保留期内最近一张 `expired` 单；预付时段起算日 = `paid_at`，按订单钉住的 `price_id` 计价。付款人无 pending 也无可匹配 expired 单的转账，写 `provider_events(channel='crypto', event_type='unmatched', outcome='ignored')`，人工走 `entitlement_grants` 处置。不退款（决策 18）。
- **22 少付**：`underpaid` 为终态——不入权益、不退、不补差，`transactions` 照记实收；人工走 `entitlement_grants`。原因：补差会引入第二笔转账与同一订单的多对一匹配，v1 不值得。
- **23 签名方**：`usdSend` 是 user-signed action，必须 master 签，已授权 agent 签会被拒（`.scratch/sigla-bot/FINDINGS-S1-authorized-agent-boundary.md` testnet 实测，错误 `Must deposit before performing actions. User: <agent>`）。web / 桌面壳不持 master 私钥，v1 付款页只展示收款地址 + 应付额，用户自行从外部钱包或 HL 官方 App 转账；壳内发起签名另票。文档：<https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint>「Core USDC transfer」。
- **24 到账来源**：轮询收款地址的 `info {type:"userNonFundingLedgerUpdates", user: 收款地址, startTime}`，取 `delta.type === "internalTransfer"`；时间范围响应每页 500 条、末条 `time` 作下一页 `startTime`；权重 20。`provider_sync_cursors.cursor` 存末条 `time`，去重靠 `provider_events` PK `(crypto, tx hash)` 与 `crypto_orders_paid_tx`。挂在 server 现有 `*/5` cron，同一 cron 翻 `pending → expired` 与清理 90 天前的 `expired` / `canceled`。文档：<https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint>「Pagination」、<https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits>。
- **待 spike**（文档未写，SIGLA-1932 交付 FINDINGS）：`usdSend` 金额小数位上限（决定 `CRYPTO_AMOUNT_DECIMALS` 是否保持 6）；`usdSend` 在收款方账本的变体名与 `hash` 字段是否如 SDK 类型所示。

### 落地记录 2026-11-17（SIGLA-1932）

- **迁移改为追加 `0007_crypto_order_matching.sql`，不改基线**：本修订写于远端库创建之前；之后 `sigla-billing-testnet` 已建并应用到 `0006`，基线不能再改。`0007` 重建 `crypto_orders`（SQLite 改不了 CHECK、加不了无缺省的 NOT NULL 列；无表外键指向它，DROP 不级联）：加 `operation_id`（存量回填 `order_id`）+ `UNIQUE (user_id, operation_id)`，`crypto_orders_pending_match` 换成 `crypto_orders_one_pending (user_id, network) WHERE status='pending'`，另加付款人匹配索引。
- **spike 结论**（[`docs/spikes/crypto-prepay-usdsend/FINDINGS.md`](../spikes/crypto-prepay-usdsend/FINDINGS.md)，testnet 实测）：`usdSend` 金额 **6 位小数**，多出的位静默截断 ⇒ `CRYPTO_AMOUNT_DECIMALS` 保持 6，标价超 6 位直接拒；收款方账本里 `usdSend` = `internalTransfer`、`sendAsset` = `send`（字段与 SDK 类型一致，行上有 `hash` / `time`）；账本金额是**转出额**，新地址首笔扣 1 USDC `fee` ⇒ 实收 = 金额 − `fee`。
- **决策 24 补充**：到账来源同时认 `send`（`token = USDC`，落到默认 perp 或 spot）——用户从 HL 官方 App 或外部钱包付款可能走 `sendAsset`，只认 `internalTransfer` 会把真钱判成无匹配。收款地址上线前须先激活（收过一笔），否则首位付款人被扣 1 USDC 落成少付。
- **状态 `paid` 只保留值域**：入账在同一 batch 内直达 `credited`，不落中间态。少付的 `transactions` 记 `kind = 'purchase'`、`subscription_id` 为空。
- **匹配细则**（决策 4′ / 21）：只认创建早于转账的单；先认 pending，没有再认 90 天内最近一张 expired。付款人不是用户记 `event_type = 'unknown_payer'`，是用户但无单记 `'unmatched'`，两者 `outcome = 'ignored'`。晚到入账事件记 `transfer.credited_late`。
- **订阅变化**：无占名额订阅（或旧的已到期，先置 `expired`）→ 新建，时段自 `paid_at`；同档仍有效 → 原行续期，新时段接在当期末；换档（期内升级 / 降档）→ 旧行 `ended_at = paid_at`，新行时段 = 自 `paid_at` 一个周期 + `prorateCryptoUpgrade` 折出的整天。时段按 UTC 日历月位移，目标月无该日落月末。
- **接口与配置**：`POST /api/user/v1/me/billing/crypto-orders`（users 会话 + body `{ priceId, operationId }`，新建 201 / 重放 200）、`GET …/:orderId`。`vars.BILLING_CRYPTO_NETWORK` + `BILLING_CRYPTO_PAY_TO`，收款地址留空 = 接口 503、cron 不拉账本；testnet / mainnet 收款地址待大佬指定团队控制的地址后填。
- **cron 断点**：`provider_sync_cursors.cursor` = 已处理末条 `time`（ms），首次无断点回看 24 小时；某笔处理抛错即停在它之前、不推断点，下个周期重试；每轮至多翻 10 页。
