---
status: accepted
date: 2026-10-23
supersedes: []
amends:
  - 0187-order-submission-returns-classified-receipt
superseded_by: []
amended_by:
  - 0215-tracked-trading-write-and-attempt-identity-ledger
codified_in: []
---

# 0204. 交易写回执的处置、终局与未决写尝试归内核

Date: 2026-10-23

## Status

Accepted（2026-10-23，大佬拍板：「不考虑任何历史负担，不留技术债，按照最佳实践」，improve-codebase-architecture 会话产出）。落地票 [SIGLA-1637](https://linear.app/forsigner/issue/SIGLA-1637)（account）→ [SIGLA-1638](https://linear.app/forsigner/issue/SIGLA-1638)（perps）· [SIGLA-1639](https://linear.app/forsigner/issue/SIGLA-1639)（spot）· [SIGLA-1640](https://linear.app/forsigner/issue/SIGLA-1640)（outcome）→ [SIGLA-1641](https://linear.app/forsigner/issue/SIGLA-1641)（web）· [SIGLA-1642](https://linear.app/forsigner/issue/SIGLA-1642)（mobile）。

决策 3 被 [ADR-0215](0215-tracked-trading-write-and-attempt-identity-ledger.md) 部分修订：账本记录带身份的尝试（结案只解自己），登记 / 回读编排收口 account `runTrackedWrite`。

部分修订 [ADR-0187](0187-order-submission-returns-classified-receipt.md)：信封增 `finality`（决策 2）；「`unknown` 永不重发」从壳的弹窗 state 下沉为内核不变量（决策 3）。0187 其余决策不变。延续 [ADR-0108](0108-trading-write-action-as-the-single-write-interface.md)（`TradingWriteAction` 不理解结果语义——本 ADR 刻意不改它）· [ADR-0049](0049-pure-headless-kernel-jsx-in-shells.md)（呈现留壳）· [ADR-0095](0095-web-copy-catalog-consolidated-into-shell.md) / ADR-0187 §6（文案表留壳且穷尽）。

## 背景

ADR-0187 让内核返回分类回执，但「拿到回执之后怎么办」仍由壳的每个调用点自己决定，落地后（2026-10-23）已出现分叉：

| 调用点 | `unknown` | `notSent` |
|---|---|---|
| web 主下单 `useOrderSubmissionPresentation` | 留窗 + 锁载荷 | 并进 `rejected` 态（抹掉「可安全重试」） |
| web `OutcomeCloseLimitDialog` | **关窗** | 留窗 |
| web `OutcomesView` / `ReverseDialog` / `useReverse` / `useMarketClose` / quick order · mobile `useMobileOrderSubmit` / `ReverseSheet` | 留窗、**不锁** | 留窗 |

mobile 呈现时序同样分叉：perps 回执 toast + 触觉都等 sheet idle，spot 只有触觉等，outcome 立即发；code → 触觉档有三张表（`hapticKindForFeedbackCode` / `SPOT_HAPTIC_KINDS` / `HAPTIC_OF_CODE`），mobile 还从触觉档反推 toast 严重度，web 读的是 `receipt.tone`。门挡下（`ran:false`）的提示在 `useQuickOrderSubmission` / `useMobileOrderSubmit` / `useMobileCancelFeedback` / `PerpOrderModifySheet` 四处手写。

更根本的是：「`unknown` 永不重发」（ADR-0187 §3，承 SIGLA-1517 / SIGLA-1555）目前只靠弹窗 state 守。弹窗关掉再打开，草稿仍在，原样可以再交一次——不变量住在了会被卸载的地方。

## 决策

### 1. 处置规则归 account domain

`@sigla/account` 发布纯函数 `writeReceiptDisposition(status)`，返回三值枚举：

| status | disposition | 含义 |
|---|---|---|
| `accepted` | `close` | 关闭写确认面 |
| `notSent` · `rejected` | `retry` | 留面可改可重提；两者文案按 code 区分，`notSent` 明说「未发出，可放心重试」 |
| `unknown` | `verify` | 留面，提交锁死，只给「核实」与「关闭」 |

单一枚举而非多个布尔：布尔组合会表达出不存在的状态（「关闭但锁死」）。壳不再写 `status === "accepted"`。

### 2. 信封增 `finality`

`TradingWriteReceipt` 增 `finality: "filled" | "working" | "failed"`，由各交易 context 的分类器填：完全 / 部分成交 → `filled`；挂单、已受理、chase 已启动、TWAP running → `working`；`notSent` / `rejected` / `unknown` → `failed`。mobile 触觉档只认 `finality`（一张三档表）；toast 严重度两壳一律读 `tone`。

code 仍是各 context 的闭合集（ADR-0187 §2 不变），`finality` 与 `status` 一样是三家共有的语义。

### 3. 未决写尝试（Unresolved Write Attempt）归内核

account 发布 React-free 原语「未决写尝试」：

- 回执 `status === "unknown"` 时，按**写目标**登记一条未决尝试。写目标由各 context 定义：票据 = 市场 × 方向；持仓行内动作（平仓 / 限价平仓 / 反手）= 该持仓。
- 各 context 的可提交裁决（`WriteActionVerdict`）读它：目标上有未决尝试时 `canRun: false`，reason `unresolvedAttempt`（`attemptable: true`，点击即提示去核实）。
- 两条解除路径：权威回读得出结论（复用各 context 既有的 recover：perps `OrderSubmitter` 的回读、spot `recoverSpotTicket`、outcome `recoverOutcomeOrder`）；或用户显式确认「我已核实」。
- 生命周期 = 会话内、按账户隔离；切账户 / 切网络即清空（与 `TradingIdentity` 代次同步）。不落盘——落盘会让一次网络抖动把下单锁过重启，而权威源始终是 HL。

**不放进 `TradingWriteAction`**：它刻意不理解结果语义（`tradingWriteAction.ts` 头注、ADR-0108），撤单 / 改杠杆没有「未决」概念；锁放在裁决层，由需要它的 context 接入。

### 4. 每壳一个写呈现生命周期

- **web**：`useOrderSubmissionPresentation` 推广为「写确认面生命周期」，ADR-0187 §7 范围内全部写入口改用它，按 disposition 关窗 / 留窗 / 锁；`settled` 态区分 `notSent` 与 `rejected`。
- **mobile**：一个回执 presenter + 一个呈现调度器（sheet 开着等 idle，否则下一个 microtask），perps / spot / outcome / positions 全部经它；toast 或表单内结果行与触觉同批发布（SIGLA-641 / SIGLA-623 不变量由调度器唯一持有）。
- 门挡下（`ran:false`：gate / superseded / `unresolvedAttempt`）的提示并入同一 hook，每壳一张 `Record` 穷尽文案表。

### 5. 范围

同 ADR-0187 §7。Convert、lending、CoreEvmTransfer 不在内（尚无交易写回执）。

## Considered Options

- **处置留在壳、只对齐各调用点** — 否。同一判断在 ~10 处，ADR-0187 落地当天就已分叉，下一个入口照样漂。
- **`unknown` 统一关窗 + toast 引导核实** — 否。重开窗即可原样重提，`unknown` 不重发沦为文案约定。
- **锁放在弹窗 / sheet state** — 否。表面卸载即失守，正是本 ADR 要修的洞。
- **锁放进 `TradingWriteAction`** — 否。它是全部交易写（含撤单 / 改杠杆）的契约，结果语义不该外溢进去（ADR-0108）。
- **锁落盘跨重启** — 否。抖动一次锁过重启，体验代价大于收益；重启后用户面对的是权威源的新状态。
- **不加 `finality`，壳按 code 映射触觉** — 否。三张表已经分叉，「这次成交了没有」是内核分类器已知的事实，让壳从 code 反推等于第二套分类。
- **处置用多个布尔（`closeSurface` / `lockResubmit` / `retrySafe`）** — 否。可表达非法组合；三值枚举恰好覆盖四态。

## Consequences

- `@sigla/account` 公开面增：`writeReceiptDisposition`、未决写尝试原语、`TradingWriteReceipt.finality`；三家 context 的裁决 reason 词汇增 `unresolvedAttempt`。`arch-order-ticket` 棘轮：新概念挂在回执 / 裁决既有类型上，不新增票据导出名。
- 用户可见变化：outcome 限价平仓 `unknown` 不再关窗；`notSent` 与 `rejected` 文案分开；`unknown` 后关窗重开，提交按钮仍锁，直至回读得出结论或用户确认已核实。
- 测试按 interface：account 一套处置表 + 未决尝试登记 / 解除 / 代次清空测试；各 context 分类器表驱动测试加 `finality` 列；壳只测「回执 → 呈现」与调度时序，删除各调用点断言 status 分支的测试。
- 全部属签名活路径：web 与 mobile 各自 testnet QA 跑通方可上生产。
- 落地顺序：account → perps / spot / outcome（并行）→ web / mobile（并行）。

## Addendum（2026-10-31）：票据写目标只经显式重查或「我已核实」解除

修订决策 3 的「两条解除路径」，统一三家到 outcome 的模型（大佬拍板）。[ADR-0215](0215-tracked-trading-write-and-attempt-identity-ledger.md) §3 把「票据不后台解锁」定为 context 产品决策、以「不传 `readBack`」表达；落地时只有 outcome 这样做，perps / spot 仍给票据传回读——回读得出结论即静默解锁，而表单留着同一份草稿，再点一次就是第二笔真实订单。

- **票据写目标**（下单票 / 快捷单：市场 × 方向）不传 `readBack`，只经两条路解除：用户点「核实订单状态」——runtime `recoverUnknownOrder(side?)` 只按该目标最新一次尝试登记的原 cloid 回读（永不重发），得出结论只结案这一次尝试，并走与直接受理同一条受理收尾（`settleSubmission`，草稿按各市场 `clearDraftOnAccept`：spot / outcome 清，perps 保留）；或用户「我已核实」。
- **后台解锁只留给无草稿的写目标**：持仓行内动作、Chase 孤儿腿看守（`concludeCloid`）。
- 多腿票据（perps 主单 + TP/SL、spot Scale）的重查要读全部 cloid，故账本增 `latestAttempt(target)`（ADR-0215 决策 1 的补充）：返回最新尝试的 handle，结论经 `handle.conclude()` 回写——重查在途时同一目标又登记的更新尝试不受影响。无 cloid（抛错路径 / TWAP）⇒ 重查 `withheld`，只能「我已核实」。
- 两壳的 perps / spot 下单票在 verify 态补「核实订单状态」入口，与 outcome 同形。签名活路径：web / mobile 各自跑通 testnet QA 才能上生产。
