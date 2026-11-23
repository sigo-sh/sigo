---
status: accepted
date: 2026-11-17
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 0311. 非下单类交易写也由内核返回分类回执，`*SubmissionAdapter` 全部删除

Date: 2026-11-17

## Status

Accepted（2026-11-17，大佬授权「不考虑历史负担，按最佳实践代拍板」，SIG-20 打磨会话产出）。落地票 SIG-20（父）及其子票。

延续并扩展 [ADR-0187](0187-order-submission-returns-classified-receipt.md)（下单提交返回分类回执）的范围；不推翻其任何决策。信封、四态 status、effect、壳文案穷尽、离线预检全部原样沿用。终局 / 处置承 [ADR-0204](0204-trading-write-receipt-disposition-finality-and-unresolved-attempt.md)。

## 背景

ADR-0187 §7 把范围限定在 perps / spot / outcome 的**下单票据**与 perps 已接 `resolveOrderSubmissionFeedback` 的平仓 / 改单入口。范围外的交易写仍是反向结构——内核向壳要 `execute({ run }) → TResult`，由壳调 `run()`、由壳判定结果。2026-11-17 架构评审核实残留 6 处：

| context | 适配器 | 写动作 |
|---|---|---|
| perps | `CloseAllSubmissionAdapter` | 一键平仓（多腿） |
| perps | `AdjustMarginSubmissionAdapter` | 逐仓加 / 减保证金 |
| perps | `TradingModeSubmissionAdapter` | 改杠杆 · 切保证金模式 |
| spot | `StablecoinSwapSubmissionAdapter` | Swap Stablecoins |
| spot | `PortfolioMarginRepaySubmissionAdapter` | Portfolio Margin 一键还款（swap 实现） |
| lending | `LendingSubmissionAdapter` | Supply / Withdraw / Borrow / Repay |

分类已在两壳漂移出用户可见的错误：mobile 一键平仓只看 `submitted === 0`，全部腿被 HL 拒绝时提示「positions or market data were unavailable」；web 正确提示「N orders rejected」。

## 决策

### 1. 范围：所有 `TradingWriteAction` 写都返回交易写回执

凡经 `createTradingWriteAction` 发出的、会打到 `/exchange` 的写，`run()` 一律 resolve 为 `TradingWriteReceipt<TCode>`（account 信封），不再接受壳注入的 `submission`。`*SubmissionAdapter` 类型整类删除，`grep -r SubmissionAdapter contexts apps` 必须为空。不打 `/exchange` 的入口动作（`useTradingWriteEntryAction` / `useLendingWriteEntryAction` 打开编辑器）不在此列。

### 2. 不另起一套「多腿六态」

评审草案提过 `allAccepted | partial | allRejected | notReady | ambiguous | failed` 的独立联合。否决：它与 ADR-0187 的四态 status 语义重叠，会让壳面对两套判别。改为 **四态 status + 各写自己的 code 闭合集**，草案的六种情况全部落成 code：

| 草案情况 | status | code（以 Close All 为例） | params |
|---|---|---|---|
| allAccepted | `accepted` | `closeAll.placed` | `submitted`, `mode` |
| partial | `accepted` | `closeAll.partial` | `submitted`, `failed`, `mode` |
| allRejected | `rejected` | `closeAll.rejected` | `failed`, `error`（首条原文） |
| notReady | `notSent` | `closeAll.notReady` | — |
| ambiguous | `unknown` | `closeAll.unconfirmed` | `submitted`, `failed`, `unknown` |
| failed（抛错） | 经 `classifyL1ActionFailure`：preDispatch → `notSent` / rejected → `rejected` / ambiguous → `unknown` | `submission.notSent` / `closeAll.rejected` / `submission.unknown` | `error` |

离线一律 `notSent` + `submission.offline`。

### 3. 多腿聚合优先级（Close All）

`unknown > 0` ⇒ `unknown`（哪怕有腿已受理——结果不明的腿可能已成交，处置必须是 `verify`，永不引导重发）；否则 `submitted > 0` ⇒ `accepted`；否则 `failed > 0` ⇒ `rejected`；否则 ⇒ `notSent`（没有任何腿发出）。整批级拒单（今天 `summarizeCloseAll` throw 的那一支）不再抛，直接分类为 `rejected`。授权类 effect 取首条被拒腿原文过 account `classifyAuthorizationReject`。

### 4. 终局（ADR-0204）在非下单写上的取值

- 结算即生效的写（保证金调整、改杠杆、切模式、lending 四动作、swap `filled` / `partial`）：`accepted` ⇒ `filled`。
- Close All：`accepted` ⇒ `working`（受理不等于全部成交，承 mobile 现行「不给成功的重量」）。
- 其余 status ⇒ `failed`。

### 5. 执行编排统一走 account `runTrackedWrite`

离线预检、写口未就绪、抛错归类、签名者上报全部复用 `runTrackedWrite`；各 context 只交 `submit` 与 `classify`。本 ADR **不**把这些写接入 `UnresolvedWriteAttempts` 账本（`unresolved` 不传）——既有的防重机制（perps Trading Mode 的 `awaitingConfirmation`、lending 的 in-flight 复用）保持原样。

### 6. 读侧附带信息进 code / params，不进第二个返回值

- 受理后权威回读失败（perps Trading Mode `refreshFailed`、lending `refreshError`）：`accepted` + 专门 code（如 `tradingMode.refreshFailed` / `lending.refreshFailed`）；`retryRefresh()` 仍挂在动作工厂上。
  - **修订（2026-11-18，SIG-20 review）**：受理后回读默认放后台、回执不等它（与逐仓保证金 / Stablecoin Swap 同口径，SIGLA-1231）。perps Trading Mode 据此改为后台回读，删 `tradingMode.refreshFailed`（per-coin 权威值随 `activeAssetData` 推送自行收敛，回读只是加速）。lending 保留 await：Earn 四动作的 max / 额度只来自写后 info 回读、没有推送收敛，先出回执就会让下一张票在旧 max 上提交；`lending.refreshFailed` 的挡板按账户存在 lending context 级 store，跨弹窗会话与四动作共享，回读成功才解。
- swap / PM repay 的冻结显示名与成交量：BigNumber 以 `toFixed()` 十进制串放进 `params`，壳只格式化；`StablecoinSwapController.lastResult` 改为 `lastReceipt`。

## Considered Options

- **只修 mobile 一处 `submitted === 0` 判断** — 否。分类仍是两份，下一个分支照样漂。
- **独立多腿六态联合** — 否，见决策 2。
- **每种写各发一个专用信封** — 否。status / effect / finality 是账户语义，ADR-0187 已裁决信封共享、code 各自。
- **顺带把这些写接入 UnresolvedWriteAttempts** — 推迟。收益存在，但会改变防重行为、扩大 QA 面；本 ADR 只做控制反转。

## Consequences

- perps / spot / lending 的公开面变化：删 6 个适配器类型；`useCloseAllPositionsAction` / `useAdjustMarginAction` / `useUpdateLeverageAction` / `useMarginModeAction` / `useStablecoinSwap` / `usePortfolioMarginRepay` / `useLending{Supply,Withdraw,Borrow,Repay}Actions` 不再收 `submission`，`run()` 结果改为各自的回执类型；`TResult` 泛型删除。
- 两壳只剩「回执 → 文案 / toast / 触觉」：web 走 `useReceiptToastPresenter`，mobile 走 `useWriteReceiptPresenter`，code → 文案 `Record` 穷尽，两壳英文原文对齐。mobile 一键平仓全拒误报随之消失。
- 测试按 interface 重写：每个 context 一套「status × 情况」表驱动分类器 unit 测试；壳测试缩成映射断言。
- 全部属签名活路径：web 与 mobile 各自 testnet QA 跑通方可上生产（Stablecoin Swap 目前只有 web 壳）。
