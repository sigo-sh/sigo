---
status: accepted
date: 2026-10-23
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0204-trading-write-receipt-disposition-finality-and-unresolved-attempt
codified_in: []
---

# 0187. 下单提交由内核返回分类回执，壳只呈现

Date: 2026-10-23

## Status

Accepted（2026-10-23，大佬拍板：「不考虑历史设计和实现负担，按最佳实践」，improve-codebase-architecture 会话产出）。落地票 [SIGLA-1610](https://linear.app/forsigner/issue/SIGLA-1610)（account + perps）→ [SIGLA-1611](https://linear.app/forsigner/issue/SIGLA-1611)（spot）· [SIGLA-1612](https://linear.app/forsigner/issue/SIGLA-1612)（outcome）。

延续：[ADR-0108](0108-trading-write-action-as-the-single-write-interface.md)（TradingWriteAction 是写路径唯一 interface——本 ADR 把「提交结果」也收进它）· [ADR-0032](0032-order-submit-feedback-toast-http-bound.md)（反馈绑 `/exchange` ack、`{tone, code, params}` 描述符形状，不变）· [ADR-0107 Order Ticket Controller](0107-order-ticket-controller-as-trading-context-order-interface.md)（Addendum B1「优先级归内核、壳只翻译」扩到提交结果）。

## 背景

perps、spot、outcome 三个交易 context 的下单提交都是同一个反向结构：内核向壳要一个 submission adapter（`execute({ vars, run }) → { status }`），**由壳调 `run()`、由壳判定状态**，内核拿壳给的 status 做后续。分类知识因此散在壳里，2026-10-23 实测已经分叉：

| 同一内核结果 | web | mobile |
|---|---|---|
| spot chase 已启动 | `accepted`（`useSpotOrderSubmission.ts`） | `unknown` + 「结果未知」提示（`useMobileSpotOrderSubmission.ts`） |
| spot `unavailable`（写口未就绪，请求未发出） | `rejected` | `unknown` |
| spot `run()` 抛错 | `rejected` | `unknown` |

另有三处同类泄漏：

- **授权类拒单识别在壳里**：builder fee 被页外撤销（SIGLA-1395）由各壳 `useRefreshOnBuilderReject` 调 `classifyReject(...).kind === "builderFeeNotApproved"` 自行识别；outcome 两壳为此反向 import `@sigla/perps`。agent 失效自愈只有 perps 的 `resolveOrderSubmissionFeedback` 会产出，spot / outcome 拿不到。
- **抛错映射在壳里**：shared-kernel 已有 `/exchange` 写失败的唯一分类点 `classifyL1ActionFailure`（`preDispatch` / `rejected` / `ambiguous`），但壳的 `catch` 各写各的。
- **拒单文案表两壳不全**：web 缺 `minNotional`，mobile 缺 `agentInvalid`，`noImmediateMatch` 英文两壳不同。

spot（`classifySpotOrderFeedback`）与 outcome（`classifyOutcomeOrderToast`）的内核分类器本身存在，漏到壳里的是**分类器之外**的那一圈：状态判定、blocked / chase / unavailable / 抛错分支、授权类 effect。

## 决策

### 1. 控制反转：`submit()` 返回回执

票据（及其他下单写入口）的提交由内核跑完、分类完，返回一张**提交回执（Submission Receipt）**。壳不再实现 `execute(run) → status`，只实现 `present(receipt)`：toast / 表单内结果行 / 触觉。各 context 的 `*SubmissionAdapter`（执行适配器）整类删除。

- loading 态从票据快照的 `submissionPhase` 读，不再靠包住 `run` 的 `submitToast` 推导。toast 仍绑 `/exchange` ack（ADR-0032 不变）。
- 内核不向壳抛异常：提交路径的异常在内核 catch，经 `classifyL1ActionFailure` 归类后落进回执。

### 2. 信封共享，code 各自

`@sigla/account` 发布泛型信封 `TradingWriteReceipt<TCode>`：`status` · `tone` · `code` · `params` · `effect?`。信封承载三家共有的语义（权威状态、授权类 effect）。**code 闭合集与分类器归各交易 context**（形状承 ADR-0032）——三家 code 差异大，不合并成通用 code。

### 3. 四态 status

| status | 含义 | 来源 |
|---|---|---|
| `notSent` | 请求未发出，可安全重试 | 提交瞬间重裁决被挡（`blocked`）· 写口未就绪（`unavailable`）· `preDispatch` · 离线 |
| `rejected` | HL 明确答复拒绝 | 回包拒单 · `classifyL1ActionFailure` = `rejected` |
| `accepted` | 已受理（含部分受理、挂单、成交、chase 已启动、TWAP running） | 回包受理 |
| `unknown` | 结果不明，只引导核实，永不重发 | `ambiguous`（传输层失败 / 超时）· 回包形状无法判定 |

`notSent` 与 `rejected` 分开，是因为「能否安全重试」是用户要的信息；`unknown` 永不引导重发（承 SIGLA-1517 / SIGLA-1555）。票据的受理收尾（清尝试位、清草稿）读同一个 status，不另判。

### 4. 授权类拒单 → effect 归 account

「这条拒单意味着授权要处理」是账户语义，不是某个交易 context 的语义。account 发布识别器：拒单原文 → `effect?`，`refreshAuthorization`（builder fee 被撤销）或 `invalidateAgent`（本次签名的 agent 失效）。三家分类器都调它，outcome / spot 不再依赖 perps。`classifyReject` 的完整文案分类留在 perps。

- **本次签名的 agent 地址由 writer 随提交结果报出**，不由壳传入（壳不知道、也不该知道是谁签的）。
- **effect 执行器归 account headless**（一个 hook，两壳共用），壳的 `useRefreshOnBuilderReject` 与 perps 专属的 `invalidateAgent` 接线删除。mobile 的 `invalidateAgent` 落到 ADR-0177 的金库静默档 agent 重新装配。

结果：spot / outcome 获得 agent 失效自愈。

### 5. 离线预检进内核

runtime 注入 `isOnline: () => boolean`；离线时不调 writer，直接返回 `notSent` 回执。mobile 壳内预检删除，web 同时获得（原先没有）。

### 6. 壳文案穷尽

壳的 `code → 文案` 与 `reject kind → 文案` 一律 `Record<…>` 穷尽映射，漏一项即编译错误。两壳英文原文对齐。

### 7. 范围

perps、spot、outcome 的票据提交，outcome 持仓行内平仓（`useOutcomeClose{Row,LimitRow,All}`），以及 perps 已接 `resolveOrderSubmissionFeedback` 的平仓 / 改单入口。

## Considered Options

- **只在壳间对齐状态判定，不动控制方向** — 否。分类知识仍在壳里两份，下一个新状态照样分叉；违背 ADR-0108「写路径知识归属内核」的方向。
- **一个通用 code 集合跨三家** — 否。perps 有 open / close / reverse × filled / partial / resting，spot 有 scale / twap，outcome 有侧与 slot；合并后的 code 要么丢信息、要么变成三家的并集，成为浅 interface。共享的只有 status 与 effect。
- **三态 status（不分 `notSent`）** — 否。把「没发出」并进 `rejected` 会让壳无法区分「可放心重试」与「交易所拒了」；并进 `unknown` 会把能确定的事说成不确定。
- **授权识别放 shared-kernel** — 否。「在 kernel 集中解码」已被否决（见 ARCHITECTURE.md「禁止的设计」）；授权是 account 的不变量。
- **壳继续传 `agentAddress`** — 否。签名者身份是 writer 的事实，壳传入等于让壳声称一件它不知道的事（mobile perps 至今传 `null`，正是因此没有自愈）。

## Consequences

- 三家 context 的公开面变化：删执行适配器类型，`submit()` / 写动作的结果类型改为回执；`arch-order-ticket` 棘轮基线随之更新（新概念挂在回执类型上，不新增导出名）。
- 测试按 interface 重写：每个 context 一套「status × 情况」表驱动分类器测试；account 一套授权识别测试；壳里 mock `run()` 断言状态的 hook 测试删除，壳只测「回执 → 呈现」。
- 两壳的下单反馈文案有可见变化（spot chase 在 mobile 不再报「结果未知」；未发出与拒单文案分开）。
- 全部属签名活路径：web 与 mobile 各自 testnet QA 跑通方可上生产。
- 落地顺序：account 信封 + 授权识别 + effect 执行器 + perps 迁移 → spot、outcome（并行）。
