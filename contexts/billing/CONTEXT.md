# Billing Context

订阅与计费的领域边界（ADR-0236，SIGLA-1923）：用户付费订阅 Bot / 策略 / 社交的功能额度。当前交付 BILLING_DB schema、domain 纯函数与加密预付通道（下单接口 + 账本入账 cron，SIGLA-1932）；Stripe / Apple 处理器、对账与 UI 随后落地。

## Ownership

拥有：档位与权益目录、价格、计费客户、付费订阅、营收账本、加密预付订单、通道事件 inbox、运维授予、权益投影、平台额度发放账本（ADR-0239 §7、ADR-0255）。

不拥有：用户身份与会话（users）、额度的计数与拦截（各执行方：bot / strategy / social / server 自己计数，见「权益」；平台额度（托管模型 + 云电脑）的消耗在 BotOwner DO）、用户在 HL 的任何金融状态、发票与税务（交给 Stripe / Apple）。

BILLING_DB 是 Sigla **自己的营收账本**，不是金融状态权威（ADR-0083）：法币侧权威在 Stripe / Apple，本库是投影 + 对账；加密侧本库是权威，链上 tx 是凭证。

## Language

**档位（Plan）**：
一组权益额度的命名包，`free` / `pro` / `max`，值域在 `plans` 参照表。`rank` 越大越高；多来源同时有效取最高。`grace_days` 是法币通道扣款失败后保留访问的天数。
_Avoid_: tier、套餐等级、会员等级

**权益键（Feature）**：
一项可被限额或开关的功能，如 `bot.routines.max`（limit，NULL = 不限）、`social.channels.enabled`（flag）。`enforced_by` 指明谁计数、谁拦截。
_Avoid_: quota key、配额项

**权益（Entitlement）**：
某用户当前生效的档位，`entitlements` 一行 = 一个用户；没行 = free。由 `resolveEntitlement` 从付费订阅与授予重算，`version` 每次重算 +1。经 SessionRpc 以 `{ planKey, accessUntil, version }` 下发，执行方按 `version` 失效缓存、自己计数。
_Avoid_: 会员身份、plan 状态

**付费订阅（Plan Subscription）**：
一条收款通道上的一段可续期访问，`plan_subscriptions` 一行。状态 `active` / `past_due` / `grace` / `expired` / `revoked`；前三者仍给访问，以 `access_until` 为准。法币通道的外部键是 Stripe subscription id / Apple `originalTransactionId`。
_Avoid_: 裸 subscription / 订阅（与推送订阅、WS 订阅撞名）

**收款通道（Payment Channel）**：
`stripe`（web / 桌面法币，托管 Checkout + Customer Portal）、`apple`（iOS 壳内唯一通道）、`crypto`（web / 桌面，HL L1 USDC 预付）。支付通道模式 `provider_mode` = `live` / `sandbox`，与部署环境、HL 网络是三根独立的轴。
_Avoid_: environment、env

**预付时段（Crypto Prepaid Period）**：
加密通道一次买 1 / 3 / 12 个月、不自动续费、无宽限、无优惠。下单时发 `crypto_orders`：应付额 = 标价，每用户每网络只允许一张 pending 单；用户从 `users.wallet_address` 转账，按付款人命中 pending 单，实收 ≥ 应付即入账，少付为终态 `underpaid`。晚到款（超 `expires_at` + 容忍期）命中 90 天内最近一张 `expired` 单，时段自 `paid_at` 起算（ADR-0236 修订 2026-11-03）。期内升级按剩余价值折成新档天数（`prorateCryptoUpgrade`，向下取整）。
_Avoid_: crypto 订阅、链上订阅

**通道事件（Provider Event）**：
Stripe webhook、Apple 通知、链上到账、每日对账差异（`reconcile`）、运维动作（`manual`）的一条记录。先写 `provider_events`，PK `(channel, event_id)` 冲突即重放、直接 200；不比 `source_updated_at` 新的事件记 `ignored`。每条事件的处理 = 一个 `db.batch`。
_Avoid_: webhook 日志、回调记录

**营收账本（Transaction）**：
`transactions` 里一笔入账或退款；退款 / 拒付为负并指回原交易，同一通道凭证只入账一次。永久保留。
_Avoid_: 订单、支付记录

**平台额度发放（Allowance Grant）**：
Bot 平台额度（ADR-0255，原托管模型额度）的一笔发放，`allowance_grants` 一行，每个 `(user_id, kind)` 终身一次、永久保留。`starter` = 起步额度（首次用托管时 DO 经 `SessionRpc.claimStarterAllowance` 领，$0.5 / 7 天，金额上限 $1）；`starter_deposit_bonus` = 入金加赠（starter 窗口内 master 在 HL 有过入金才发，金额与到期同 starter，判据 `hasHlDeposit`）。重复领取回原记录。只记发放，消耗在 DO 的额度桶。
_Avoid_: 试用、新手礼包、赠送订阅（与付费订阅 / 授予无关）

**授予（Grant）**：
不经任何通道的人工权益（补偿、合作、内测），`entitlement_grants` 一行，`[starts_at, ends_at)` 内且未撤销时参与权益判定。
_Avoid_: 赠送订阅、comp 订阅

## Published Language

- `@sigla/billing`：封闭枚举（通道 / 模式 / 状态 / 账本种类）、快照与权益类型、`FREE_PLAN_KEY`、常量（订单有效期 30 分钟、到账容忍 10 分钟、默认宽限 7 天）、纯函数 `resolveEntitlement` · `accessUntil` · `cryptoExpectedAmount` · `prorateCryptoUpgrade` · 加密预付裁决（`judgeCryptoPayment` / `matchCryptoOrder` / `planCryptoCredit` / `cryptoPeriodEnd`）· `mapStripeStatus` · `mapAppleNotification`；模型额度发放的常量（`STARTER_ALLOWANCE_USD` / `_DAYS` / `_MAX_USD`）与纯函数 `starterAllowanceAmount` · `newStarterGrant` · `newStarterDepositBonusGrant` · `hasHlDeposit`；没有 JSX / React / store。
- `@sigla/billing/server`：`.` 门 + 起步额度领取用例（`claimStarterAllowance` / `claimStarterDepositBonus`）、`createD1AllowanceGrantRepository`、HL 账本读 `fetchHlDepositLedger`；加密预付用例（`placeCryptoOrder` / `settleCryptoTransfer` / `syncCryptoLedger` / `maintainCryptoOrders`）、`createD1CryptoPrepayStore`、收款账本读 `fetchHlPaymentLedgerPage`；Stripe / Apple 处理器后续在此导出。
- 下发给执行方的权益契约是 `@sigla/users/server` 的 `SessionEntitlement`（`VerifiedSession.entitlement`，可选），执行方不依赖 billing 包。

## Relationships

- **billing → users**：只引 `user_id`（跨库无外键）；加密付款人匹配读 `users.wallet_address`，经 users 门取，不写 USER_DB SQL。
- **billing → bot / strategy / social**：Customer-Supplier（billing 是 Supplier）。下发档位与 `version`，执行方自己计数、自己拦截；billing 不集中计量用量（决策 14）。
- **billing ⊥ HL 金融状态**：加密收款只把链上 USDC 转账当凭证，不读也不存用户在 HL 的仓位 / 余额。入金加赠只读 master 的 `userNonFundingLedgerUpdates` 判「有过入金」（只读、不落库，结论只体现为发不发一行）。
- **billing → bot**：平台额度发放经 `SessionRpc` 回执交给 BotOwner DO（契约 `StarterAllowanceGrantor` 住 `@sigla/bot/server`，同推送订阅数）。

## Storage

BILLING_DB 结构与语义见 `docs/data/billing-db/billing-db.md`；迁移在 `apps/server/migrations/billing/`。通道状态映射、保留策略与 HL 转账待核项见 ADR-0236。
