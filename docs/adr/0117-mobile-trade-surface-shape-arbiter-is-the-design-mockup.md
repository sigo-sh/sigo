---
status: accepted
date: 2026-09-10
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# ADR-0117: 原生交易页形态判官是 mobile 设计稿，现货是 perps 骨架的能力子集

状态：Accepted（2026-09-10，`/grill-with-docs` 会话产出）。用户逐项裁决了形态基准、能力集、控件摆位、底部区、复用策略与切票方式。

🟠 **部分 superseded by [ADR-0136](./0136-mobile-input-primitive-floating-label-steppers-retired-blur-quantization.md)**（2026-09-18）：只取代「下单票据输入框的形态」这一面——「label 在上 / 值在下」换成浮动 label，± 步进下岗。本 ADR 的主结论（**判官是设计稿**、现货是 perps 能力子集、缺席而非禁用）**不变，且正是 0136 的依据**：稿换了输入框交互，照判官改。

🟠 **部分 superseded by [ADR-0190](./0190-design-arbiter-is-ticket-pinned-design-canvas-legacy-mockups-archived.md)**（2026-10-25）：只取代判官的**载体**——「设计稿」不再指仓库里的 `screen-trade.jsx`，改为交接票钉住的 Design canvas artboard 版本（canvas / artboard / version 三元组）；已上线且无钉住版本的屏，判官是现行代码。本 ADR 的主结论（判官是设计稿、现货是 perps 能力子集、缺席而非禁用）**不变**。

本决策只管 **`apps/mobile` 原生交易页的形态**（哪些控件在、摆哪、谁跟谁一致）。领域口径、金融算术、写路径不在范围内，仍归各 context 的 CONTEXT.md 与既有 ADR。

## 背景：两条基准并行了两周

原生现货交易面（SIGLA-463，2026-09-02）起票时选的形态基准是 **`apps/web` 的现货页**——这条基准写死在代码注释里（`apps/mobile/src/screens/trade/spot/SpotOrderForm.tsx`「形态与 web 现货逐字对齐」），并由 SIGLA-523 把「方向切换器 + 单颗提交」也按 web 现货定死。

而 perps 交易面从 SIGLA-584 / 589 / 591 / 593（2026-09-09~10）起，基准是 **mobile 设计稿** `docs/design-system/mockups/Sigla/src/screen-trade.jsx`。

两条基准并行的结果：同一个 App 里两个市场类型的下单卡、底部区、header 图标各走各的，且**没有任何一条规则说过它们应该不同**。SIGLA-561 已经收敛过一次版式（单列堆叠 → 左盘口 + 右下单区），但只覆盖了两列骨架，下单卡内部与底部区没跟上。

## 决策：判官是设计稿，现货是 perps 的能力子集

**`apps/mobile` 交易页的形态判官是 mobile 设计稿。** `apps/web` 现货页不再是原生壳的形态基准——两者的形态前提不同（web 是响应式栅格，mobile 有独立稿），共享的是内核、口径与术语，不是布局。

**稿本身没有分两屏。** `screen-trade.jsx` 是一份组件 + 一个 `isSpot` 开关（L139），现货 = perps **减去**内核不支持的能力块，其余（订单类型下拉、单位选择、summary、Positions/Orders line tabs、百分比滑杆）逐项相同。

因此现货**缺席**这几块，且是缺席而不是留空或禁用：

| 缺席的块 | 为什么 | 稿的出处 |
| --- | --- | --- |
| 保证金模式 / 杠杆 / 账户类型 pills 行 | 现货无杠杆 | L759 `!isSpot` |
| Funding 费率与倒计时 | 现货无 funding | L472 `!isSpot` |
| Liq. Price 摘要行 | 现货不会被清算 | L472 `!isSpot` |
| 数量单位的 `Margin` 档 | 现货无保证金 | L198 `isSpot ? [] : [...]` |
| Reduce only / 随单 TP·SL | `contexts/spot` 无此能力，HL 现货侧亦然 | 内核事实 |

对称地，现货**保留**自己的能力集：订单类型 `limit / market / chase / scale / twap`（`SpotOrderAssessment.ts:21`，与 web 现货同集，无条件单）、数量口径 `size / value`（base coin / quote，无 Margin）。

**能力差异靠组件缺席表达，不靠空值分支。** 两个市场类型共用**纯呈现件**（价格输入、数量输入 + 单位键、订单类型行、底部 LineTabs 骨架），ticket 绑定各自留在 `spot/` 与 `order-form/`——这是 SIGLA-589 抽 `TradeMarketHeader` 的同一形态。

## 被否的替代

**继续以 web 现货为基准。** 否决理由是形态前提不同：web 现货页活在响应式栅格里、与 desktop 三栏共用一棵树（ADR-0026 修订、ADR-0021 Addendum），mobile 有自己的稿。沿用它等于让原生壳的形态由一个它并不共享的约束决定。SIGLA-523 当时的结论在「基准是 web 现货」的前提下是对的，前提换了才随之推翻——不是它当时判错。

**把两个 order ticket 统一成一个接口。** 否决理由是能力集本就不同：perps 有条件单 / 随单 TP·SL / reduceOnly，现货有 chase 但无这三样。硬统一会在接口上长出一批 `capabilities` 空值分支，收益是零。共用只做到呈现件为止。

**挂进 ADR-0021 或 ADR-0026 的 addendum。** 否决理由是宿主不对：ADR-0021 讲的是**响应式 web** 的移动布局树、ADR-0026 讲 **web app 层**的面板装配，两者都不管原生壳。`apps/mobile/AGENTS.md` 专门警告过 ADR-0021 / 0023「名字带移动端但说的是响应式 web」这个陷阱——把原生壳的形态决策挂进去只会加深它。

**只改代码注释、不落 ADR。** 否决理由是这正是「后人会问为什么」的那一类：`SpotOrderForm.tsx` 的错基准注释已经存在两周，任何读它的 agent 都会照着继续对齐 web。

## 后果

- 现货下单卡与底部区按 perps 骨架重排；`SpotOrderTicketProvider` 里把订单类型钉死 `limit`、数量口径钉死 `size` 的 `useEffect` 拆除。
- 现货底部区从「Recent trades 卡 + Spot open orders 卡」两张堆叠卡，改为 LineTabs `Balances / Open Orders` + `Cancel all` + `History` 入口，与 perps 同位。Recent trades 卡删除——市场级数据不进账户区，perps 面与稿都没有它。
- 存量证据面跟着改：Maestro flow 修选择器（按 [ADR-0116](./0116-agent-device-as-mobile-verification-driver.md) 冻结，**只修不新增**），vitest 改断言，新增覆盖走单测层。`sigla-463-spot-trade-roundtrip` 必须保留可跑——它是现货签名活路径的唯一端到端证据。
  实测落地量（SIGLA-594）：**4 份 flow** 各补一步「先把订单类型切到 Limit」——现货草稿初态是 `market`（`INITIAL_SPOT_ORDER_DRAFT`），拆掉钉死后价格框只在 Limit 档存在；**8 份 vitest 改断言 + 1 份新增**（`SpotOrderInputs.test.tsx`）。`sigla-463-spot-trade-roundtrip` 不碰价格框，未改动。
- 新增市场类型（稿 L494 的 HIP-3 第三档）沿同一骨架落，不再各起一套。
- 领域术语零新增，`contexts/spot/CONTEXT.md` 不动——这是壳形态决策，不是领域决策。

## 落地票

- **SIGLA-594** 下单卡按稿还原，范围扩到 perps + spot 两市场（共用呈现件一次抽出）
- **SIGLA-596** 现货底部区按 perps 骨架重排（`Balances` / `Open Orders` tab + `Cancel all` + `History`）
- **SIGLA-597** chart 屏打通现货 candle feed（现货看图入口的能力侧）
- **SIGLA-585** header 剩余差异，已补一条「现货 header 无 K 线键」；键本身归它，点下去看到什么归 SIGLA-597
- **SIGLA-598** 下单卡 `Available` 旁的转账入口（稿 L1004 的 ⇄ 图标），从 SIGLA-594 摘出，尚待裁决目的地与语义
- **SIGLA-523** 结论被本 ADR 推翻，已留 comment 指回 SIGLA-594（状态保持 `Done`，它当时的判断在当时的前提下成立）
