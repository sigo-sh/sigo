---
status: accepted
date: 2026-08-29
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0115-trading-runtime-independent-of-display-scheduling
  - 0361-chase-boundary-draft-hooks-exempt-from-order-ticket-ratchet
codified_in: []
---

# ADR-0107: Order Ticket Controller 作为交易 context 的下单接口

## 状态

Accepted（2026-08-29）。Addendum B（2026-10-04）重写决策 2 的逐侧裁决形状。

部分 superseded by [ADR-0115](./0115-trading-runtime-independent-of-display-scheduling.md)（2026-09-09，设计已接受、尚未实施）：决策 1、3 的整份动态 ticket 返回与 React hook 组装执行输入改为稳定运行时句柄、细粒度读切片和独立命令读取；一个深 module、唯一编辑写口及领域裁决内聚继续有效。本轮实施覆盖 Perps、Spot；Outcome 仅在公共类型变化影响它时迁移和回归，不要求本轮重构其运行时。

## 背景

Perps、Spot、Outcome 三个交易 context 目前从 `.` 门发布 draft store、assessment、size resolver、max-size resolver 与 patch builder 等下单零件。web 与原生 App 必须了解这些零件的组合顺序、跨字段不变量、blocker 优先级和提交前重评时机，才能回答“这一侧能否提交”并构造写侧 intent。

这个浅 interface 已让实现复杂度散回壳层：原生 App 曾用 `marginDelta > available` 自造余额闸，web 曾按 `blockers[0]` 判断余额不足（SIGLA-431）。相同的 draft 写入又散布在三市场的壳与 headless 调用方中，调用方可绕过 application 层 patch builder，直接制造不满足 basis、book-level、TWAP 或 TP/SL 互斥规则的中间态。

## 决策

### 1. 一个深 module 取代一组下单零件

每个交易 context 的生产下单 interface 收敛为 `useOrderTicket(coin)`。它一次发布字段回显、逐侧裁决、唯一写口与提交动作：

```ts
type OrderTicket = {
  readonly fields: OrderTicketFields;
  readonly buy: SideVerdict;
  readonly sell: SideVerdict;
  readonly dispatch: (intent: OrderIntent) => void;
  readonly submit: (side: OrderSide) => Promise<SubmitOutcome>;
};
```

`fields` 是壳可渲染的只读回显视图；壳不取得 draft store，也不拼 patch。所有用户编辑都表达成 `OrderIntent` 交给 `dispatch`，跨字段 normalization 由 reducer 原子完成。`submit(side)` 在 context 内基于最新状态重算该侧裁决，再执行已经坍缩出的写侧 intent；壳不自行重评，也不直接拿 repository 提交草稿。

因此，交易 context 的 `.` 门不再发布 `useOrderDraft` / `useSpotOrderDraft` / `useOutcomeOrderDraft`、`assessOrderDraft`、`resolveOrderSize`、`resolveMaxOrderSize` 与 `orderDraftPatchFor*`。这些名字可以作为 module 的私有 implementation 继续存在，但不属于 Published Language。

### 2. 裁决让非法提交与 blocker 顺序依赖不可表达

```ts
type SideVerdict =
  | {
      readonly canSubmit: true;
      readonly blockers: ReadonlySet<never>;
      readonly footer: Footer;
      readonly maxSize: BigNumber;
      readonly vars: PlaceOrderVars;
    }
  | {
      readonly canSubmit: false;
      readonly blockers: ReadonlySet<Blocker>;
      readonly footer: Footer;
      readonly maxSize: BigNumber;
      readonly reason: Blocker;
    };
```

`vars` 只存在于 `canSubmit: true` 分支，调用方无法提交一张已被裁决为不可提交的票。`blockers` 使用 `ReadonlySet`，只提供按 kind 查询的集合语义，不发布数组排序这一 implementation detail。不可提交分支另给稳定的 `reason`，其选择优先级由 context 内部拥有。

### 3. 纯核与薄 hook 分层

裁决与 intent reducer 是 in-process 纯计算，落在各 context 的 `application/order/`：接收显式 draft、行情、账户、capacity 与偏好输入，返回字段视图和逐侧裁决。测试以“构造输入 → 调用 → 断言输出”穿过 controller interface，不需要 React 或真实网络。

`headless/hooks/useOrderTicket.ts` 只负责从 context 自有 hooks/store 取得依赖、调用纯核，并把 `dispatch` / `submit` 接到 context 自有写路径。它不重新实现 normalization、金融计算或 blocker 判据。

这具体化但不推翻 [ADR-0049](./0049-pure-headless-kernel-jsx-in-shells.md)：ADR-0049 决定平台中立 headless 能通过唯一 `.` 门，本 ADR 决定交易下单面只让一个深 interface 通过该门。两壳仍各自渲染 JSX。

### 4. shared-kernel 只拥有跨市场形状

通用 `OrderTicket` / `SideVerdict` / reducer mechanics 与跨市场 intent 基形落在 `packages/shared-kernel/src/order-ticket/`。Perps、Spot、Outcome 分别提供真实 adapter，拥有本市场的 fields、intent 扩展、blocker、footer、vars、normalization 与提交规则。

这符合 [ADR-0007](./0007-bounded-context-per-package-vertical-slice.md) 的依赖方向：各交易 context 单向依赖 shared-kernel，没有 context ↔ context 互引；shared-kernel 不导入任何交易 context，也不拥有任何市场业务语义。三市场已有独立 draft/assessment/提交实现，故这是由三个真实 adapter 支撑的 seam，不是为假想复用建立的 indirection。

### 5. controller 不是第二个聚合

Controller 是下单 module 的外部 interface，负责编辑意图归约、当前裁决与提交编排；它不拥有 HL 权威金融状态，也不接管 in-flight 订单生命周期。每个交易 context 的 `OrderSession` 仍是唯一真聚合，继续拥有 cloid 唯一、乐观生命周期与 reconcile，不变量定义保持 [ADR-0009](./0009-downstream-client-tactical-ddd.md) 不变。

### 6. 生产写口与测试摆设分离

生产侧唯一 draft 写口是 `dispatch(intent)`，不提供 `setDraft`、patch escape hatch 或只读 draft store 出口。测试若需要快速摆出复杂场景，使用 `@sigla/<ctx>/testing` 的 `seedOrderDraft()`；测试门不进入生产 bundle，也不扩大生产 interface。

新的行为测试以 controller interface 为测试面。迁移完成后，只验证旧零件 implementation detail、且已被 controller 测试覆盖的测试应删除或改写，不在新 interface 之下继续叠一层脆弱测试。

## 否决方案

- **继续发布零件并要求壳按文档组装**：无法从类型上阻止第二套判据、patch 绕过与 blocker 下标依赖，问题保持原样。
- **Controller 之外继续发布只读 draft**：调用方仍需理解内部字段与 normalization，Published Language 没有真正收敛；未来也容易重新长出写逃逸。
- **Strangler 式长期保留 `setDraft` 与 `dispatch` 双写口**：迁移期存在两条可表达相同动作但不共享不变量的生产路径，无法证明哪条是权威口。三个市场按依赖顺序各自一次性切换。
- **把三市场业务规则统一进 shared-kernel**：会让技术基座拥有 Perps 超集语义并侵蚀 bounded context；shared-kernel 只保留参数化形状和机制。
- **把 controller 建成新聚合**：Sigla 不拥有订单、仓位或资产的权威写模型；这会与 `OrderSession` 重叠并违反下游客户端战术 DDD。

## 后果

- 壳只学习 `fields`、`SideVerdict`、`dispatch(intent)` 与 `submit(side)`，basis 清理、book 点击降级、TWAP 清理、TP/SL ⇄ reduce-only 等规则获得单一 locality。
- `ReadonlySet` 与 discriminated union 会迫使所有调用方迁移，属于刻意的编译期破坏性变更；不保留兼容别名。
- Perps 先落地以压满超集风险；Spot 落地前必须用它验证 shared-kernel 泛型没有泄漏 Perps 语义，装不下时调整通用形状而非给 Spot 打旁路补丁；Outcome 可与 Spot 在 Perps 后并行实例化。
- 三市场迁移后，`apps/web` 与 `apps/mobile` 不再拥有 draft normalization、金融门控或提交 intent 构造逻辑；测试 seed 只从各 context 的 `/testing` 门取得。

## Addendum（棘轮计数口径，2026-09-04 · SIGLA-538）

### A1. `arch:order-ticket` 只统计 ticket / draft 来源的具名导出

`scripts/arch-order-ticket.mjs` 原先把三个 `.` 门的**全部**具名导出计入棘轮。这条口径与它自己声明要守的东西（决策 1 的「下单零件不再从 `.` 门发布」）不等价：由于 `--update` 分支在 `grew` 非空时同样 `process.exit(1)`，baseline 抬不上去，实际效果变成 **perps / spot / outcome 的 `.` 门永远不能再发布任何 Published Language**——展示投影、读模型派生、行情格式化一律撞墙（SIGLA-471 与 SIGLA-509 落地后即恒红）。

[ADR-0108](./0108-trading-write-action-as-the-single-write-interface.md) A3 已经为 `headless/actions/` 开过一次同型豁免，理由是「该面按定义只会长、与棘轮要守的目标正交」。同一论证对展示投影 / 读模型派生成立：它们既不是 ticket 也不是 draft 表面。继续按类逐个开豁免是黑名单，会随每一类新面无限增长。

裁决：棘轮改为**白名单**——只统计从 ticket / draft / assessment 源模块 re-export 的名字（模块路径任一段含 `ticket` / `draft` / `assessment`，大小写不敏感）。这恰好是决策 1 点名要收敛的那一组下单零件；其余 Published Language 不在本闸守备范围，由「刻意发布」review 与各自的闸约束。A3 的 `headless/actions/` 豁免被本口径吞并（actions 模块本就不在白名单内），不再单独存在。

棘轮同时从**基数**改为**名单**：baseline 存的是每个门当前发布的 ticket/draft 名字集合，diff 逐名打印。这样「把 `application/order/ticket/` 改名从而让一批名字掉出口径」不会表现成一次普通收缩——baseline diff 会明写少了哪 8 个名字，评审看得见。

口径收窄换来三道 fail-closed 补偿，三者都不受计数口径影响：

1. **`.` 门只准做具名 re-export。** 本地声明导出（`export const X = …`）与无源模块的 `export { X }` 无法归属来源，会成为绕过棘轮的逃逸口，直接判红。三个门当前均为纯具名 re-export，改动零成本。
2. **`export * as ns from "…"` 判红。** 整包命名空间出门时逐名计数看不见它，等于把整个 ticket 模块发布出去而棘轮记 0。
3. **旧零件名恒判红。** 决策 1 点名的 `use*OrderDraft` / `assess*OrderDraft` / `resolve[Max]*OrderSize` / `orderDraftPatchFor*` 无论从哪条路径 re-export、也无论换成什么别名都判红（按 `propertyName` 原名与导出名双查）。

另加**口径失活探针**：任一 `.` 门的 ticket/draft 名单收缩到空，说明源模块被改名而白名单没跟上，判红而非静默放行。

`--self-test` 新增 9 组对照，覆盖「ticket 表面积增长被拦 / draft 源模块增长被拦 / 展示投影新增放行 / 本地声明逃逸口判红 / 无源模块 re-export 判红 / 命名空间 re-export 判红 / 旧零件名回归判红 / 旧零件名改别名仍判红 / 失活探针判红」。baseline 同步换成新口径的真实名单：perps 43、spot 15、outcome 9 个名字。

## Addendum B（逐侧呈现裁决，2026-10-04）

### 背景

决策 2 把 blocker **优先级**判给了 context，但只下沉了一个 `reason`。`SideVerdict` 仍把 `blockers: ReadonlySet` 与 `issues` 原样摆在壳面前，于是「报哪条错、何时报、聚焦哪格、哪个 blocker 置灰按钮、footer 某格印 N/A 还是 `--`」在两壳各答一遍且已分叉：

- web `PerpsOrderForm.tsx` 13 处 `hasBlocker`，本地 `showAttemptErrors` 门、`sizeLimitOf` 自定 `insufficientMargin > exceedsMaxPosition` 优先级；
- mobile `orderSubmitIntent.ts`（285 行）自建「视觉顺序必填 walk + 空框判定 + 30 行 blocker→焦点表 + `HARD_DISABLED`」，与内核 `canAttempt`（`OrderSubmission.ts` 硬编码 4 个 `missing*`）是两套置灰口径；
- 确认页：web 在 `run()` 落 `unknown` 时手工重建 `PerpsPlaceOrderConfirmPayload`；maker/taker 费率档规则两壳各抄一份（均注释「同内核 estimatedFee」）；
- footer：数量为空回落当前仓强平价（官方行为，comment-374）、未连接 → `--`、`canPreview` 门只在 web；两壳各有一份「字符串里没有数字 ⇒ 强平价缺席」的判定。

### B1. `SideVerdict` 发布呈现态，不再发布 blocker 集合

`blockers` 与原始 `issues` 退出 Published Language。逐侧裁决改为（shared-kernel 泛型，三市场各给 adapter）：

```ts
type SideVerdict<Code, Field, Footer, Confirmation, Vars> = {
  readonly button: "ready" | "attemptable" | "unavailable";
  /** 不可提交时的主原因（按钮文案 / toast），优先级 context 私有。 */
  readonly reason: Issue<Code, Field> | null;
  /** 经「提交尝试」门控后的逐字段反馈（Field Feedback）。 */
  readonly feedback: ReadonlyMap<Field, Issue<Code, Field>>;
  /** 表单级（非字段）反馈。 */
  readonly formFeedback: ReadonlyArray<Issue<Code, Field>>;
  readonly footer: Footer;
  readonly confirmation: Confirmation | null;
  readonly maxSize: BigNumber;
} & ({ readonly canSubmit: true; readonly vars: Vars } | { readonly canSubmit: false });

type Issue<Code, Field> = {
  readonly code: Code;
  readonly field: Field | "form";
  /** 可直达的补救入口，如 perps `exceedsMaxPosition` → 调杠杆。壳不再按 code 推断。 */
  readonly remedy?: string;
  readonly params?: Readonly<Record<string, string>>;
};
```

壳拿不到 blocker 集合，`hasBlocker` 式消费在类型上不可表达；code 只用于每壳一张穷举 `Record<Code, MessageDescriptor>` 文案表（Lingui catalog 按壳独立，ADR-0012）。

### B2. 「提交尝试」是 ticket 状态，`run()` 返回尝试结果

- 每侧一个 `attempted` 位归 ticket 所有：对不可提交草稿 `run()` 置位；切 tab、提交成功、草稿重置清零。壳不持有 reveal 状态。
- 每个 blocker 在 context 私有元数据表里声明 `field`、`revealOnAttempt`（空必填类：尝试前不亮）与 `disposition`。`feedback` 由 shared-kernel 机制按 `attempted` 计算。
- 对不可提交草稿 `run()` 返回 `{ ran: false, reason: { kind: "action", issue, focus } }`：`focus` = 当前 tab 视觉顺序中第一个空必填字段，否则主原因所在字段。必填字段顺序是 context 按 tab 发布的领域事实，字段枚举细化到可聚焦粒度（Scale 起止价分开、`attachedTpsl` 独立）。两壳的「点下单后发生什么」因此同一；呈现形态（行内 / toast / 聚焦动画）留壳。

### B3. 按钮态：默认可尝试，只有「点了也毫无意义」才 `unavailable`

`disposition: "unavailable"` 只给点击无法产生任何有意义反馈的 blocker（tab 不支持、行情未就绪、写口未就绪）；其余一律 `attemptable`，点击即聚焦 + 亮主原因。`reason` 同时供按钮文案使用（对齐官方「预校验写在按钮文案上」）。

本条取代 [ADR-0108](./0108-trading-write-action-as-the-single-write-interface.md) A2 中由内核硬编码 `canAttempt` 白名单决定置灰的口径，以及 mobile `HARD_DISABLED_*` 表；A2 的 `disabled = isPending || !(canRun || attemptable)` 公式不变，只是 `attemptable` 的来源改为本条。理由：置灰按钮把「为什么不能下」藏起来，可点 + 解释是可访问性与可发现性的最佳实践；两壳必须同一口径。

### B4. 确认页与 footer 由 context 解析完毕

- `confirmation` 覆盖全部 `vars.kind`（含 chase），费率档、总量、`Order Value` 回落在内核定稿；`run()` 的 `unknown` 等结果携带本次尝试的确认 payload，壳不重建。
- footer 每格发布值状态 `{ kind: "value", … } | { kind: "notApplicable" } | { kind: "unknown" }`。当前 basis 坍缩并对齐 lot 后，本单数量非有限或 ≤0 ⇒ `Order Value` / `Margin Required` 为 `notApplicable`，不依赖连接或仓位；强平价未连接为 `unknown`，已连接无仓 / flat 为 `notApplicable`，有非 flat 仓则保留 SIGLA-964 裁决的当前仓权威 `liquidationPx`（快照 null 为 `notApplicable`）。正数量的规则不变：reduce-only ⇒ `Margin Required` 不适用，其它不可预览情况 ⇒ `unknown`；滑点估算并入 footer。**哪几格出现**按各壳设计稿（[ADR-0117](./0117-mobile-trade-surface-shape-arbiter-is-the-design-mockup.md) / ADR-0061 Axis I），不由内核决定。

账户尚未读到时不能把未知仓位当作无仓：2026-10-09 大佬裁决，零数量的强平价在 loading / error 无 cachedAccount 时保持 `unknown`；loaded 或 error 有 cachedAccount 才按已有快照判仓位。金额两格仍为 `notApplicable`。

同日大佬裁决，web `Order Value` 统一按三态格式化：`notApplicable` 印 `N/A`、`unknown` 印 `--`，包含正数量 Chase / TWAP 等已有不适用状态。此项只统一占位呈现，正数量的内核估算 / 提交不变；mobile 不恢复已经下线的 `Order Value` 行。

零数量例外依据 [SIGLA-1161 最新 triage](https://linear.app/forsigner/issue/SIGLA-1161#comment-7eecf260)。[官方强平文档](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/liquidations) 区分订单估算与已有仓位强平价，未定义 footer 占位；占位口径由官方 testnet [config-B9nbF9py.js](https://app.hyperliquid-testnet.xyz/assets/config-B9nbF9py.js) 的 `YQ` / `c6` / `s6` 取证（hash 会变，2026-10-09 复核保存的 bundle），反混淆伪码如下：

```js
notional = parsedSize * (limitPrice ?? mid); // 空 / 非法 / 零数量得到 0
orderValue = notional ? formatQuote(notional) : "N/A";
marginRequired = notional && !reduceOnly ? formatQuote(notional / leverage) : "N/A";
solveLiquidation: if (absPosition === 0) return null;
                 if (liquidation <= 0 || liquidation > 1e15) continue;
formatLiquidation = price === null ? "N/A" : formatPrice(price);
```

isolated 与 cross 共用该求解器；数学强平价 ≤0 仍为 null / `N/A`。triage 将 isolated 1x 实测 `0.0` 推断为 IEEE-754 正残差，未作为设计规则；不复刻 float 噪声（ADR-0101 / 金融算术全程 BigNumber）。

### B5. 测试面与落点

- 裁决实现从 `application/order/submit/` 迁入 `application/order/ticket/`；`assessOrderDraft` 等私有零件的直测按决策 6 全部改写到 runtime / controller interface（补 `PerpsOrderTicketRuntime` 直测），终态不留直测私有零件的测试。壳侧 `orderSubmitIntent` 及其测试删除。
- 每个市场一次切干净（kernel + 两壳同一刀），不设新旧双面过渡；`arch:order-ticket` 名单只减不增——新增内容全部是 verdict 字段，退役 `orderFooterMarginRequirementKind`、`summarizeOrderConfirmation` 等壳侧零件导出。
- 覆盖 Perps、Spot、Outcome 三市场（Outcome 的呈现裁决不依赖其 ADR-0115 运行时迁移）。

### 否决

- **壳持有 `showAttemptErrors` / 聚焦 walk**：即现状，两壳已分叉。
- **保留 `blockers` 只是"建议别用"**：靠自觉的约束会被下一张票打穿（SIGLA-431 前科）；从类型上移除。
- **按内核现有 `canAttempt` 白名单统一置灰**：把多数原因藏进灰按钮，且该白名单是实现巧合不是设计。
- **跨壳共享一张文案表**：Lingui catalog 按壳独立，共享需引入第三处抽取管线，收益只是省一张穷举表。
