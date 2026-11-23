---
status: accepted
date: 2026-09-28
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# ADR-0154: TWAP 时长与子单调度估算是 HL 协议事实、归 shared-kernel；SDK 挡路的 L1 action 走 kernel 共享直发出口

## 状态

Accepted（2026-09-28，大佬授权代为决策；出自 [SIGLA-903](https://linear.app/forsigner/issue/SIGLA-903) spec，实现拆为 SIGLA-904 ~ 908，本 ADR 随 [SIGLA-904](https://linear.app/forsigner/issue/SIGLA-904) 落盘）。

**取代**：

- `contexts/spot/CONTEXT.md`「TWAP」词条的两条裁决：「时长取 [5m, 24h]、上限受 SDK `twapOrder` schema 约束」与 _Avoid_「复用 perps 的 `computeTwapSchedule`」。前者的「SDK 约束」随 SIGLA-904 失效（24h 暂留为 UI / assessment 边界）；后者随 SIGLA-905/906 迁移时从 CONTEXT 删除，在此之前两个计算器仍各自存在。
- 现货代码注释里指向「ADR-0104」的 signL1Action 绕过口引用。ADR-0104 是 `account-mode-summary-mirrors-hyperliquid`，与 TWAP 无关；这条引用一直是错的，改指本 ADR。

## 背景

官方现货 TWAP 的 Running Time 是 5 分钟 ~ 7 天，Sigla 现货只到 24 小时。这个上限不是 HL 定的：`@nktkas/hyperliquid@0.33.1` 的 `twapOrder` valibot schema 把 `m` 限在 `[5, 1440]`（`esm/api/exchange/_methods/twapOrder.js`），`m > 1440` 在请求发出前就抛 `ValidationError`。HL 实际受理到 `m: 10080`（SIGLA-141 spike，`.scratch/twap-advanced/FINDINGS.md`，testnet `/exchange` 返回 running ack）。

perps 早已绕过：`PerpsOrderSubmissionWriter` 自组 `twapOrder` / `trailingStop` action，用公开低阶 `signL1Action` 签名后直接 POST `/exchange`。这条通道是 perps 的私有方法，现货用不了，所以现货还停在 SDK 的 1440 上。

另一方面，时长边界（5 / 10080 分钟）、子单间隔（30 秒，官方文档「A suborder is sent every 30 seconds」，[Order types](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/order-types)）、子单数 `⌊总秒 ÷ 30⌋ + 1`、每子单量 `min(总量, max(均分, 10 ÷ 价格))` 都与产品面无关，官方现货和 perps 用同一个函数。现货与 perps 却各写了一份计算器（`spotTwapSchedule` / `twapSchedule`），已经开始分叉。现货当年拒绝复用 perps 计算器，理由是禁止跨 context 横向引用。

## 决策

### 决策 1：TWAP 时长与子单调度估算归 `packages/shared-kernel`

它们是 HL 协议事实，不是某个 context 的领域不变量，按 [ADR-0102](./0102-directory-four-buckets-and-slicing-constitution.md) 的四桶判据落 kernel。现货「不复用 perps `computeTwapSchedule`」的理由是跨 context 引用禁令；下沉 kernel 后两个 context 都只消费 kernel，这条理由不再成立。先例是 [ADR-0103](./0103-chase-order-client-resident-trading-process.md) 把 Chase 的协议级算法下沉 kernel。

实现随 SIGLA-905（kernel 值对象与调度估算、perps 迁移）与 SIGLA-906（现货迁移、放开 7d）。两个 context 继续各自产出 `invalidTwapDuration` blocker，写路径的 `m` 取 kernel 值对象的总分钟数。

### 决策 2：SDK 未覆盖或被 SDK schema 挡住的 L1 action 走 kernel 共享直发出口

`createL1ActionDispatcher`（shared-kernel `.` 门，「HL SDK 封装」桶）是唯一一条「组好的 action → `signL1Action` → POST `/exchange`」通道。perps 的 `twapOrder` / `trailingStop` 与现货的 `twapOrder` 共用它，现货不再调用 SDK 的 `client.twapOrder`。

出口的语义与抽出前的 perps 实现逐项一致：

| 项 | 语义 |
|---|---|
| nonce | 每次 dispatch 从注入的 `nonceManager` 取一次（Account context 唯一源） |
| builder | 出口不注入。builder 是 action 内容，由调用方按协议决定；`twapOrder` / `trailingStop` 协议层都没有 builder 字段 |
| vaultAddress / expiresAfter | 缺省不带，与 `createExchangeClient` 一致（无默认 vault / 过期）。显式传入时同时进签名与请求体 |
| 键序 | 原样签名、原样发送，不 canonicalize。L1 action hash 按 insertion order msgpack 编码，键序由调用方按协议构造器负责 |
| 错误映射 | 签名失败 → `preDispatch`；transport 异常交 `classifyL1ActionFailure`：SDK 校验 / 钱包错误 / `requestSent:false` → `preDispatch`，HL `ApiRequestError` / HTTP 429 → `rejected`，其余 → `ambiguous` |
| 响应解析 | 低阶 transport 不做 schema 校验。各 action 的解析器在 ACL 边界区分明确拒绝与畸形响应；`twapOrder` 的解析器 `parseTwapOrderResponse` 由 kernel 提供，两个 context 共用 |

**与 [ADR-0008](./0008-shared-ws-transport-per-context-decode.md)「kernel 零领域整形」的关系**：不冲突，不 supersede。ADR-0008 禁的是把 WS 流的**领域语义**（持仓 / 余额 / mid freshness）集中解码进 kernel。`parseTwapOrderResponse` 解的是写 ack 的协议信封，产出协议标识 `twapId` 或三分类失败，不产出任何 context 的领域结构，性质与 SDK 具名方法自带的响应校验相同——绕过 SDK 之后，这一步由出口补回。`twapId` 之后的结果类型、提示语义仍归各 context。

perps 的 `OrderWriteError` 与现货的 `PlaceSpotTwapResult` 各自把三分类映射到本 context 的结果类型。现货 TWAP 没有 cloid，`ambiguous` 映射为 `unknown` 且**不得自动重发**；唯一重放是 HL 明确的 nonce 冲突拒绝，与现货下单同口径（`retryNonceConflictOnce`，重放时重新取 nonce 签名）。

## Considered Options

- **升级 `@nktkas/hyperliquid`** — 否。能不能放开取决于上游 schema，而上游 schema 本来就可能落后于协议；直发出口与 SDK 版本解耦。
- **现货复制一份 perps 的 `dispatchRawAction`** — 否。builder、nonce、错误映射会各自演化，正是 SIGLA-903 要消除的分叉。
- **出口直接抛各 context 的错误类型** — 做不到。kernel 不认识 perps 的 `OrderWriteError`，所以 kernel 只给三分类，由各 context 映射。
- **出口内部做 nonce 冲突重放** — 否。perps 的 raw action 抽出前不重放，出口保持原语义；需要重放的调用方自己包 `retryNonceConflictOnce`。

## Consequences

- 本 ADR 随 SIGLA-904 落地的只有决策 2。这一步是预重构：现货 UI 与 assessment 仍按 24h 上限拦截，用户可见行为不变。7d 由 SIGLA-906 放开。
- 现货 TWAP 被 HTTP 429 拒绝时，结果从 `unknown` 变为 `error`。这是对齐 perps 语义的有意改动：429 是 HL 明确拒绝，请求没有被处理，归 `unknown` 会误导用户去核实一笔不存在的 TWAP。
- 其他 SDK 不挡路的写 action（`order` / `cancel` / `twapCancel` 等）仍走 `createExchangeClient`，不迁移。
- **复核触发条件**：HL 在官方文档中发布 `trailingStop`，或 SDK 覆盖并放开 `twapOrder` 的 `m` 上限时，重评哪些 action 仍需走直发出口。
