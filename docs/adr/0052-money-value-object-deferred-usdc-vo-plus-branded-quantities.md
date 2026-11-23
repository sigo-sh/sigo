---
status: superseded
date: 2026-07-02
supersedes: []
amends: []
superseded_by:
  - 0132-quote-display-four-intent-gates-zero-optional-params-rounding-guard
amended_by: []
codified_in: []
---

# Money value object：本期 defer，目标设计 = USDC VO（锁 quote 维度）+ branded 量类型

## Status

🔴 **Superseded by [ADR-0132](./0132-quote-display-four-intent-gates-zero-optional-params-rounding-guard.md)**（2026-09-17）。本 ADR 自带的三条「重启触发条件」中，**格式化碎片化**与**跨包重复**两条已被举证满足（6 份并行 `formatUsd`、3 份私有 `QUOTE_DISPLAY_DECIMALS`），故按本文自己写的规则重启。0132 采纳下面目标设计的**格式化那一半**（拆成四个按意图具名、零可选参数的门），**不做** branded `Price`/`Size`——第三条触发条件（单位混用 bug 进生产）至今未满足。另注：下面「`Usdc` VO 内建 2dp floor」一句已被 [`docs/spikes/hl-display-rounding/FINDINGS.md`](../spikes/hl-display-rounding/FINDINGS.md) 证伪（官方全线 HALF_UP）。

accepted（2026-07-02 架构深化会话定案，**decision = defer**）。本 ADR **不产代码**——它是「评估过 Money VO、决定本期不做」的决策记录 + 目标设计存档 + 重启触发条件，防止以后重新 litigate、也不丢已想清的设计。

同批架构深化落地的 5 个候选见各自 commit（channel decode 原语 / draft hooks 消 twin / TP/SL leg view 深模块 / perps mutation 工厂 / 盘口 MarketConfig helper）；本条是第 6 个候选（Money VO）的结案。

## 背景

`packages/shared-kernel/src/money/` 名为 "Money"，实际只有 `safeBN` / `safeBNNullable` 入口守卫 + `Numeric` 类型别名——**没有值对象**。一个候选提议：「`money` 只有 `safeBN`，裸 BigNumber 漏进数十文件 → 做真 Money value object」。

评估后**推翻该候选的前提**：

1. **「裸 BigNumber 漏进 N 文件」是误判**。全仓 ~98 个 `bignumber.js` importer 里，contexts 侧压倒性集中在 `domain/entities`、`application/order`、`domain/calculators`、`infrastructure`——**这些本就是金融算术层，用 BigNumber 是宪法强制的**（`no-restricted-syntax` lint 就是逼你在这儿用 BigNumber、禁 `Number()*Number()`）。BigNumber 出现在算术层是 **intended substrate，不是泄漏**。

2. **域里「单一 Money 类」本身是错的**。金融量异质、各有单位与规则：Price（HL 5 sig figs + per-asset tick，szDecimals 派生）、Size（base coin，szDecimals lot）、Usdc（quote 币，2dp floor）、Ratio（ROE% / funding / leverage，无量纲）。把 Price/Size/Usdc 塞进一个 `Money` 类 = leaky、四不像。而 per-kind 的 tick/lot/格式化规则**已封装在 `PerpMarket`/`SpotMarket` 实体 + calculators 里**。

3. **没有 demonstrated pain**：
   - USDC 格式化并未散落——`toFixed(2, ROUND_FLOOR)` + 千分位 + signed-PnL 早收敛在 `market.formatQuoteValue` / `formatQuoteValueFormatted` / `formatPnL`。
   - 单位混用（price + size、两个 USDC 相乘）**未出过 bug**——BigNumber lint + 实体边界 + 密集 testnet 测试已挡住。
   - branded 类型会防一类**当前并未发生**的 bug。

## 决策

**本期不建 Money VO。** 最佳实践 ≠ 永远建最完备抽象，而是**有真实重复/浅接口/痛点才深化**（YAGNI）。同批其余 5 候选都有真实重复（跨壳 twin、10 函数泄漏 ctx、6 hook 逐字孪生、3 adapter 手拼字面量）故值得做；Money VO 没有——它的「重复」是 BigNumber 出现在本就该用它的算术层，且金融路径每次触碰都带 testnet 回归成本。**无痛点时铺开 = 反 YAGNI + 拿 testnet 已验数学冒险。**

同时**修正 `money/` 名不副实**：文档点明本模块 = BigNumber 入口守卫（ACL parse），非值对象；域层用 BigNumber 是 intended substrate 非泄漏。堵死误导性前提。

## 目标设计（若重启，按此形态，非本期实施）

不是 god-Money，而是**「USDC 一维建真 VO + 其余量 brand 类型」**，三层：

1. **`Usdc` 值对象 —— 唯一真·Money 深模块**（住 `shared-kernel/money`）：immutable、内建 2dp floor、`plus/minus/times/div/compare`、`format()` / `formatSigned()`（PnL 带号）/ `formatWithThousands()`。接口窄（一笔 USDC 金额），实现深（吞散落的 `toFixed(2,FLOOR)` + 千分位 + signed-PnL 符号）。**边界锁死在 quote 维度**，不碰 price/size。

2. **编译期 branded 类型 `Price` / `Size` / `Ratio`**（零运行时成本）：`type Price = BigNumber & { readonly __unit: "price" }` 之类，让「Size 传进要 Price 的参数」「price + size」在**类型层**就红。跨单位合法运算（`price × size → Usdc`）走**显式 typed op**，不是随手 `.times()`。

3. **Market 实体仍是 Price/Size 的 tick/lot 权威**：Price/Size 格式化天生 market-parametric（szDecimals），**不**让 Price 自我格式化 → 保留 `market.formatPrice/formatSize`，但其收/吐 branded `Price`/`Size`，签名自文档化。

`safeBN` 定位不变：ACL 入口，把 HL DTO / 用户输入脏 string parse 成 typed quantity。

**落地序（若实施）**：calculator 层先吐 typed quantity（收益最大、离 UI 最远、测试最密）→ entity 边界 → application → UI format；calculators/entities 内部继续用 BigNumber 做算术，变的只是**出入口类型**从 `BigNumber` 收窄成 `Usdc`/`Price`/`Size`。

## 重启触发条件

出现下列**真实痛点**之一时重开本 ADR、按上面目标设计分期实施（先 `Usdc` + 一个 calculator 样板一期、闸门 + testnet 复核后再摊）：

- 真出现**单位混用 bug**（price 当 size、USDC 维度算错）逃过 lint 与测试进了生产；
- USDC 金额的解析/格式化**真开始碎片化**（`market.formatQuoteValue` 之外冒出多份并行实现）；
- 新增 context/壳导致 quote 维度算术**跨包重复**到 `formatQuoteValue` 收敛不住。

## 影响

- 无代码变更。`money/Money.ts` 注释 + `shared-kernel/CONTEXT.md`「Money / BigNumber 金融算术」词条补一句「本模块 = 入口守卫非 VO；域层 BigNumber 是 intended substrate」。
- 六候选架构深化收官：5 个落地，Money VO 以「defer + 设计存档」结案。
