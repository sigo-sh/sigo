---
status: accepted
date: 2026-08-29
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# ADR-0108: TradingWriteAction 作为交易写路径的唯一 interface

## 状态

Accepted（2026-08-29）。

## 背景

交易写路径需要三样输入才能回答「这个按钮现在能不能按、按下去会发生什么」：账户侧的写意图门（`TradingGate`，`contexts/account`）、动作侧的可提交裁决（各交易 context；下单面已由 [ADR-0107](./0107-order-ticket-controller-as-trading-context-order-interface.md) 收敛为 `SideVerdict`）、以及本次写的 in-flight 状态。

三样输入都已存在且形状正确，**但把它们折叠成一个答案的知识没有归属**，于是每个写入口各折一遍。当前有 23 个写入口在做这件事（web 21 个、mobile 2 个），且已经折出了互相矛盾的结果：

- `apps/web/src/pages/trade/positions/close/MarketCloseDialog.tsx:93` 手写 `lotSize.gt(0) && mid !== undefined && !isPending && !belowMinNotional`；同目录的 `LimitCloseDialog.tsx:151` 对同一个问题调内核 `canSubmitCloseDraft(...)`。兄弟弹窗、一条规则、两个拥有者。
- `apps/web/src/pages/trade/chart/quick-order/useQuickOrderSubmission.ts:136-144` 与 `apps/web/src/pages/trade/order-form/PerpsOrderForm.tsx:257-259` 对「同一市场、同一 `PlaceOrderVars`」给出三种不同的 gate × verdict × pending 组合。
- `useQuickOrderSubmission.ts:97-113` 的 `ensureTradingReady` 是一个五臂 `gate.kind` switch，其中 `Ready → false` 是死分支——壳在做本不该由它做的判断，并且做错了。

分叉已经蔓延到 interface 本身：`useTradingWriteIntent` 被定义了两次（`contexts/account/src/headless/providers/tradingWriteIntentContext.ts` 与 `apps/mobile/src/platform/trading-write-intent/tradingWriteIntentContext.ts`），mobile 那份多出 `guardSubmission` / `readiness` / `requestEnableTrading`。

兜底闸也已经证明这个缺口是结构性的：`scripts/trading-write-entry-audit.mjs` 用 525 行逐文件枚举每个 signer 消费者的 signer 数、guard 数与写调用数，**在干净 `develop` 上是红的**——SIGLA-430 改名三个文件后注册表即过期。闸必须枚举，正是因为没有一个 module 可以指。

此外 `TradingGate`（`contexts/account/src/headless/hooks/useTradingGate.ts:17`）当前有 14 个成员，把「门裁决」（`kind` / `canAttempt` / `canSubmit`）与「Enable Trading 连签流程」（`enableTradingSteps` / `enableTradingPhase` / `isEnabling` / `enableError` / `enableNeedsDeposit` / `signsSilently` 等）混在一个 interface 里。实测后者只有 8 个文件消费，且全部是 Enable Trading 的 UI。

## 决策

### 1. 一个深 module 取代散落的折叠

交易写路径的生产 interface 收敛为 `TradingWriteAction`：

```ts
interface TradingWriteAction<TResult, TActionReason> {
  readonly disabled: boolean;
  readonly reason?: WriteBlockReason<TActionReason>;
  readonly isPending: boolean;
  readonly run: () => Promise<WriteRunOutcome<TResult>>;
}
```

`run()` 是唯一入口，且**恒安全**：门为 `NeedsEnableTrading` 时它开说明窗，需要确认时它走确认，`Ready` 时它才真提交。`disabled` 只表示「按下去什么都不会发生」（输入非法或已 in-flight），不表示「门没开」。

这里刻意**不**采用 ADR-0107 `SideVerdict` 的 discriminated union。那里的载荷是 `vars`，union 让「从非法状态构造订单参数」不可表达，是对的；这里的载荷是回调，union 会迫使每个调用方分支 `canRun`，等于把组合重新交还给壳。单一恒安全入口在本位置更深。

### 2. `TradingGate` 劈成两个 interface

- `TradingIntentGate`：`kind` / `canAttempt` / `canSubmit`。写路径的输入，但按 D3 壳并不直接消费它。
- `EnableTradingFlow`：连签步骤、阶段、进行中、错误、需充值、静默签名能力。只由 Enable Trading 的 UI 消费（account popover CTA、Explainer、OnboardingGateCTA、Deposit host、mobile EnableTradingSheet）。

不劈的话第 3 条收不干净：一个 14 成员的 interface 摆在每个写入口面前，就还会被拿去拼第二套判据。

### 3. 各交易 context 发布成品 action，壳不再见到门与裁决

折叠工厂落 `contexts/account`（它拥有门这条不变量），泛型 over 动作侧的裁决与结果。各交易 context 用该工厂把自己**每一个写按钮**包成成品 hook（`usePlaceOrderAction(side)` / `useCancelOrderAction(order)` / `useUpdateLeverageAction(...)` 等），落在各 context 的 `headless/actions/`。

工厂不放 `packages/shared-kernel`：kernel 不能 import `contexts/account`，为绕开方向而把 `TradingIntentGate` 结构化成泛型参数是纯粹的绕路。方向上 `account ← 交易 context` 本就成立（account 是 Supplier），[ADR-0007](./0007-bounded-context-per-package-vertical-slice.md) 不变。

壳因此**取不到** `gate.canAttempt` / `gate.canSubmit`，也不自行组合 pending——分叉在类型上不可表达。

### 4. reason 分两层，outcome 只加一层

```ts
type WriteBlockReason<TActionReason> =
  | { readonly kind: "gate"; readonly gate: TradingGateKind }
  | { readonly kind: "action"; readonly reason: TActionReason };

type WriteRunOutcome<TResult> =
  | { readonly ran: false; readonly reason: WriteBlockReason<never> }
  | { readonly ran: true; readonly result: TResult };
```

reason 两层是为了不让 account 认识 `belowScaleMinNotional` 这类市场语义——`OrderDraftBlocker` 是 25+ 成员的 perps 专属 union，压进全局闭集即违反依赖方向。

outcome 只加「有没有跑起来」这一层：module 拥有的知识止于门 / 确认 / in-flight，写出去之后 HL 说了什么归各 context。订单的 `TResult` 仍是 `OrderSubmissionOutcome`，其 `accepted` / `rejected` / `unknown` 三态是 [ADR-0032](./0032-order-submit-feedback-toast-http-bound.md) 的订单语义，**不外溢**到撤单与改杠杆（它们没有 `attempts`，也没有同等含义的 `unknown`）。

### 5. 粒度 = 一个按钮一个 action

判据是「一个 `disabled` + 一个 `run`」。下单因此是**动作 × 侧**：perps 的双按钮逐侧硬拦是刻意规则（见 `contexts/perps/CONTEXT.md`「条件单」词条：不共用单一 `submitDisabled`，否则会用 `draft.side` 误禁另一侧合法按钮）。撤单类天然一对一。粒度若对不上按钮，壳就又要在 action 之上挑选，等于没有收敛。

### 6. 通知与确认：决策进 module，渲染留壳

module 输出 `WriteBlockReason` 与 `WriteRunOutcome` 的 code，壳负责文案与渲染通道——沿用 `orderSubmissionFeedback` 已确立的先例，内核保持 toast-free（[ADR-0049](./0049-pure-headless-kernel-jsx-in-shells.md)）。

确认弹窗的**决策**与 pending 状态机进 `run()`（`confirmBeforeOrder` 当前在下单面与 quick order 各写一遍），壳每个 surface 挂一个 dialog host 从 action 读 pending。

文案不新建第三张表：gate 层复用既有 Enable Trading 文案，action 层复用 `orderDraftIssueMessages`，壳按 `reason.kind` 分派。

### 7. 闸从路径注册表改成 ESLint 规则

删除 `scripts/trading-write-entry-audit.mjs`，换成 `no-restricted-imports`：`useTradingSigner` / `useExchangeRepo` / 各 `*ExchangeRepository` 只准被折叠工厂与各 context 的 `headless/actions/` import，壳里出现即 lint error。改名不再让闸变红，新写入口不进目录就编译/lint 不过。

切换必须红绿双证：先在壳内造一个直接 import `useExchangeRepo` 的文件验规则报红，再删；删旧脚本与上新规则在同一个 commit，不留无闸窗口。

### 8. 迁移一次切干净，perps 全量含两壳

按 context 依次一次性切换，不保留 `setDraft` 式的兼容别名、不保留双写口——理由同 ADR-0107：两条能表达同一动作但不共享不变量的生产路径，无法证明哪条权威。

**perps 的第一刀必须同时含两壳**：`apps/mobile/src/screens/trade/positions/useMobileOrderSubmit.ts` 直接消费 perps context，接口一改即编译不过，「mobile 排最后」对 perps 写路径不成立。spot、outcome 依次跟上。

覆盖面是**全部 signer 写**（下单 / 平仓 / 反手 / 撤单 / 批量撤单 / Close All / 改杠杆 / 调保证金 / 仓位 TP-SL / 终止 TWAP / spot repay），不是只有下单类——否则第 7 条的闸依然 derive 不出来。

## 否决方案

- **只发布折叠工厂，让壳在调用点自行拼 `{gate, verdict, isPending}`**：把「拼哪三个」留在 23 个调用点，分叉的根没拔掉。
- **让各写 hook 自己返回 readiness**（`useCancelOrder()` 直接吐 `disabled`）：要改内核 6 个写 hook 的签名，且部分 verdict 来源在壳（如 close plan），塞不进去。
- **继续暴露 `canAttempt` / `canSubmit` 两轴**：两轴语义是刻意的（差授权时入口仍可点以打开说明窗），但保住语义的方式应是让错误组合不可表达，而不是把两个 boolean 继续摆在壳面前——当前 21 个 web 站点两个都在用，混用即分叉来源。
- **统一 outcome 三态**：会让撤单与改杠杆长出 `attempts` 与 `unknown`，把订单语义摊给所有动作。
- **把折叠放 `packages/shared-kernel`**：kernel 不能 import account，只能把门结构化成泛型参数；通用的那一半恰恰是 account 自己拥有的东西，绕道 kernel 只增加一层。
- **保留 `trading-write-entry-audit.mjs` 并持续维护注册表**：它已在干净 `develop` 上变红，且每次改名都会再红一次；枚举式闸只能证明「注册表是新的」，不能证明「没有第二条写路径」。
- **分期只切下单类**：在 perps 内部造双路，与本 ADR 第 8 条自相矛盾。

## 后果

- 壳只学习 `disabled` / `reason` / `isPending` / `run()` 四样；门的种类、逐侧裁决、确认时机、说明窗时机获得单一 locality。
- 这是刻意的编译期破坏性变更，23 个调用点全部要改，不保留兼容别名——姿态同 ADR-0107。
- `TradingGate` 劈分会碰到交易页以外的 8 个文件（account popover / Explainer / OnboardingGateCTA / Deposit host / mobile EnableTradingSheet 等），均为纯改 import 与解构。
- 覆盖全部 signer 写 + perps 首刀含两壳 ⇒ web 与 mobile 各自都要 testnet QA 才能上生产（沿用现状硬约束）。这是本决策最大的一笔成本。
- 测试替换不叠加：断言壳内局部 boolean 的用例删除，新测试打 action interface（纯折叠不需要 React）。受影响的五个 React 测试合计 2161 行（`PositionCloseDialogs` 578 / `OpenOrdersView` 561 / `QuickOrderController` 461 / `usePositionActions` 338 / `PerpsOrderForm` 223），预期净减。
- `apps/mobile/src/screens/trade/positions/` 当前 13 个文件、约 2432 行**零测试**；本次切换要求补上测试面，不允许照搬旧逻辑不加测。
- **未覆盖面**：`contexts/prediction` 另有第三套独立的门实现（`application/tradingGate.ts` + `resolveTradingReadiness.ts` + `headless/hooks/usePredictionTradingGate.ts`），并仍发布 `useOrderDraft`。其入口已随 SIGLA-405 下线，本 ADR 不覆盖它；若该面重新上线，需按本 ADR 一并收敛。

## Addendum（SIGLA-441 落地修正，2026-08-29）

首刀（perps 下单按钮，两壳）实现时发现三处原文与现实对不上，均已由大佬裁决并落地。**后续票按本节的形状实现，不按上文字面。**

### A1. `run()` 的 `ran:false` 带泛型可选 reason

决策 4 写的 `WriteBlockReason<never>` 让 action 臂不可居留，即「`run()` 只会因为门跑不起来」。实际有四种落点：① 门挡下 ② `disabled` 时仍被调用（动作侧 blocker，或已 in-flight）③ 用户在确认框取消 ④ 真提交。②③ 装不进 `never`。最终形：

```ts
type WriteRunOutcome<TResult, TActionReason> =
  | { readonly ran: false; readonly reason?: WriteBlockReason<TActionReason> }
  | { readonly ran: true; readonly result: TResult };
```

取消**不带** reason——取消不是「被拦」，壳据此区分「我被挡了」与「我自己反悔了」。

### A2. 裁决多一格 `attemptable`

`WriteActionVerdict` 的 `canRun: false` 臂加可选 `attemptable`：不可提交但**点击仍有意义**（`run()` 带 action reason 返回，壳据此亮出逐格错误）。

理由：perps 的下单按钮本来就不是用 `canSubmit` 禁用的，而是更弱的 `canAttempt`——点一个「可表达但不可提交」的草稿会把逐格错误亮出来。把 `disabled` 直接接到 `canRun` 会堵死这条既有路径。`disabled` 的判定因此是：

```
!canAttempt            → true   （解析中 / 角色不对：点了确实什么都不会发生）
canAttempt && !canSubmit → false （未连接 / 待授权：点击会打开门 UI）
否则                    → isPending || !(canRun || attemptable)
```

> `attemptable` 的来源已由 [ADR-0107](./0107-order-ticket-controller-as-trading-context-order-interface.md) Addendum B3（2026-10-04）改为逐 blocker 的 `disposition`（默认可尝试），不再是内核硬编码的 `canAttempt` 白名单；上式不变。

### A3. `arch:order-ticket` 棘轮豁免 `headless/actions/`

[ADR-0107](./0107-order-ticket-controller-as-trading-context-order-interface.md) 留下的 `scripts/arch-order-ticket.mjs` 是单向棘轮：perps / spot / outcome 三个 `.` 门的具名导出**只准减不准增**，连它自己的 `--update` 都拒绝放宽。它与本 ADR 决策 3「各交易 context 发布每一个写按钮的成品动作」正面冲突，且会挡住本批全部实现票。

裁决（已被 [ADR-0107](./0107-order-ticket-controller-as-trading-context-order-interface.md) Addendum A1 吞并，2026-09-04 · SIGLA-538：棘轮改为只统计 ticket / draft 来源的导出，actions 桶本就不在白名单内，本条豁免不再单独存在）：棘轮计数**跳过 `headless/actions/` 的 re-export**，继续死守它真正要守的两样——旧 draft 写口（`useOrderDraft` 类）不得回归、ticket / draft 表面积只准减。新增的动作面改由决策 7 的 `no-restricted-imports` 约束（签名者与 exchange repository 只准被折叠工厂与各 context 的 actions 桶引用）。切换已红绿双证：非 actions 桶导出 +1 仍红、壳里 import `useOrderDraft` 仍红。

### A4. 确认宿主的形状

决策 6 的「壳每个 surface 挂一个 dialog host 从 action 读 pending」落成 account 发布的 `useWriteConfirmationHost<TPayload>()`：持有 `pending` / `request(payload)` / `confirm()` / `cancel()` / `close()`。`request` 返回的 Promise 由 `run()` 等待——确认放行、取消作废。`confirm()` **不关窗**（窗要承载提交进度），关窗由壳按结果决定，三态语义不下沉到 account。

mobile 的 sheet 经 `@gorhom/portal` 渲染在 SheetHost 处，拿不到交易屏层级的 context，因此不读 `action.isPending`，改由 sheet 自己的本地 `submitting`（按下确认到被关掉之间恒为提交中）+ 调用方在 `run()` 落地后 `dismissSheet()`。

## Addendum（全仓严格边界，2026-08-30）

### A5. 壳不再持有完整写门或原始 signer

全仓迁移完成后，`apps/web` / `apps/mobile` 的业务代码禁止 import `useTradingWriteIntent`、`useTradingIntentGate`、`TradingWriteIntentContext`、`TradingWriteIntentControl` 与 `useTradingSigner`。各 context 的 headless 写 hook 自行从 Account Supplier 取得 signer；壳只消费成品 action。

两个非写动作例外改为窄接口，不构成第二条门：被动生命周期观察者用 `useTradingGateKind()`；明确的 Enable Trading CTA 用 `useRequestEnableTrading()`。Mobile 平台接线经 `TradingWriteIntentAdapterProvider` 注入 gate 行为，不直接持有 Context。`eslint.config.mjs` 的 `no-restricted-imports` 与 `arch:trading-write-fixtures`（Web / Mobile / deep import / namespace import 阳性 + 窄 hook/action 阴性）永久守住该边界。

### A6. 覆盖 Lending，Prediction 仍排除

「全部 signer 写」包含 Lending Supply / Withdraw；二者由 `useLendingWriteActions` 把交易门、动作可用性、表单可表达性与 pending 折成同一 `TradingWriteAction`，Earn 不再根据 `gateKind` 重建 `canAttempt` / `canSubmit`。Spot Repay 同样属于本边界。

Prediction 使用 Polymarket 独立协议、独立 signer 与独立 gate，继续不纳入 HL `TradingWriteAction`；这不是兼容例外，而是 bounded context / 上游协议边界。

### A7. 动作必须拥有 mutation；平台只适配呈现

成品动作的 `run()` 必须闭合到 context 自己持有的真实 mutation。壳不得向动作注入任意
`submit()` callback，也不得 import 原始 mutation hook 后自行拼门、pending 或失效刷新。

平台呈现必须覆盖真实 payload / outcome（如下单、平仓、还款）时，context 接受一个**按业务命令
定型**的 submission adapter。动作把不可替换的 `vars` 与真实 `run` 一并交给 adapter；adapter
只能决定何时调用 `run`、如何呈现结果，不能改写写入目标。只观察终态的轻量反馈（如撤单 / 终止
TWAP）可在壳侧包裹成品 action 的 `run()`，但壳仍不得把 callback 反向注入 context。逐行动态动作
发布 domain-target factory；同一 surface 的兄弟按钮发布 action suite，共享一个 mutation 与
submission phase。

打开编辑器、确认框或 sheet 仍属于 Trading Write Intent，但统一消费 account 的
`useTradingWriteEntryAction()`。该 action 不接 callback，壳只能在其成功结果后执行本地 UI
effect；旧的 per-context 任意 callback entry factory 已删除。

`eslint.config.mjs` 同时封禁各 context 已退役的 raw mutation import 名；即使将来有人误把它们
重新导出，壳也无法绕过成品动作边界。

## Addendum（确认后复核作废，2026-10-08 · SIGLA-901）

### A1'. `ran:false` 多一种落点：`superseded`

A1 的落点清单漏了第五种：⑤ 用户已在确认框**放行**，但 `createTradingWriteAction` 的确认后复核发现本次写意图已作废（`prepare().isCurrent()` 为假 = runtime 换代 / 草稿变了；`captureReadiness().isCurrent()` 为假 = 账户就绪快照过期；或 `guard()` 不放行而门本身仍开 = runtime 失效 / 身份换代）。它原先被并进了③的形状（裸 `{ ran: false }`），壳在类型层面无法区分「用户自己反悔」与「用户以为下了单、其实被吞」，两壳因此静默丢单。最终形：

```ts
type WriteRunAbortReason<TActionReason> =
  | WriteBlockReason<TActionReason>
  | { readonly kind: "superseded" };

type WriteRunOutcome<TResult, TActionReason> =
  | { readonly ran: false; readonly reason?: WriteRunAbortReason<TActionReason> }
  | { readonly ran: true; readonly result: TResult };
```

- 取消仍**不带** reason（A1 不变）。
- `superseded` **不进** `WriteBlockReason`：后者同时驱动按钮常驻 `reason`，「已过期」只在 `run()` 结局里有意义。
- 复核顺序：先 `isCurrent()` / readiness，再 `guard()`。会话离开 `Ready`（含授权失效）在下单路径上先被 readiness 判为 `superseded`——只报错、不在确认 sheet 收起途中叠开门 UI；用户再点一次时由确认**前**的 `guard()` 正常开门。readiness 仍成立而 `guard()` 不放行时：门真关了 ⇒ gate 臂（guard 已开出门 UI）；门仍开（`canSubmit`，即 runtime 失效 / 身份换代等非门原因）⇒ `superseded`，免得冒充门臂被壳当成「门 UI 已兜底」。
- 壳的义务：`superseded` ⇒ error toast + 失败触觉（mobile），web 确认窗不会自己关（决策 6），由展示层关窗后报错；草稿不动，用户重新确认即可。

### A1''. `superseded.cause`：确认后被门 / 裁决拦下也是 `superseded`（SIGLA-1177）

A1' 之后仍有两处把确认后的拦截返回成与确认前相同的形状：确认后裁决翻转（`after.verdict.canRun === false`，行情 / 余额变动不 bump `runtime.revision`）与确认后门真关了。壳无法区分「确认前被拦」与「确认后被拦」，web 确认窗因此停在 idle、Confirm 成死按钮。最终形：

```ts
| { readonly kind: "superseded"; readonly cause?: WriteBlockReason<TActionReason> }
```

- 用户**真的开过确认窗**之后，任何没提交的结局都是 `superseded`：裁决不可提交 ⇒ `cause = {kind:"action", reason}`；门真关了 ⇒ `cause = {kind:"gate", gate}`（`guard()` 已开出门 UI）；草稿 / 就绪换代 ⇒ 无 cause（同 A1'）。
- 确认前被拦仍是 `gate` / `action` 臂（壳不关窗，不会误关另一笔在途 run 的窗）。`confirmBeforeOrder=false` 时 `confirm()` 立即放行、没有「确认后」，故 `prepare()` 多一个可选 `confirmationRequested()`（缺省 = 开过）：未开窗时仍返回原臂。
- `WriteBlockReason` 不动（仍驱动按钮常驻 `reason`）。壳取展示原因用 `abortBlockReason(reason)`（superseded 取 cause，其余原样）；`OrderTicketRuntime` 对 action cause 同样 `markAttempted(side)`，逐格原因随之亮出。
- 只留一份 run 逻辑：`useTradingWriteAction` 的 `run()` 不再自写，改为按最新 ref 现折 `createTradingWriteAction`（`confirmation` 映射成 `prepare`、透传 `intent.captureReadiness`），图表快捷下单因此自动获得 A1' 的 `superseded` 与就绪换代检查。
- 壳的义务：presentation 对任何 `superseded` 关窗 + toast（含带 cause 的）；表单对 action cause 按 `cause.reason.focus` 聚焦（窗已关，不再叠第二条原因 toast）；快捷下单对 gate cause 补 `WrongRole` / `Resolving` 两档提示；mobile 两处同按 cause 聚焦。

