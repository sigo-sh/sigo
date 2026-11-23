---
status: accepted
date: 2026-09-17
supersedes:
  - 0052-money-value-object-deferred-usdc-vo-plus-branded-quantities
amends: []
superseded_by: []
amended_by:
  - 0331-two-shell-convergence-mirror-logic-in-context-headless-and-symmetric-feature-tree
codified_in: []
---

# quote 金额展示按意图分四门：零可选参数 + rounding 闸

## Status

accepted（2026-09-17，[SIGLA-727](https://linear.app/forsigner/issue/SIGLA-727) 裁定）。

**Supersedes [ADR-0052](./0052-money-value-object-deferred-usdc-vo-plus-branded-quantities.md)**（Money value object：本期 defer）。0052 的 decision = defer，并自带三条重启触发条件；本 ADR 的背景节逐条举证其中两条已满足，故按 0052 自己写的规则重启，而非绕过它。0052 的**目标设计**（`Usdc` VO + branded `Price`/`Size`）本 ADR 只采纳一半，差异见「被否决的方案」。

不与 [ADR-0102](./0102-directory-four-buckets-and-slicing-constitution.md)（四桶判据）冲突——本 ADR 的落点判断正是照它做的。

## 背景

### 病灶是 API 形状，不是某一处写错

USDC 金额格式化的 rounding 是**可选参数 + `ROUND_FLOOR` 默认值**：

```ts
// contexts/perps/src/domain/entities/PerpMarket.ts:306
formatQuoteValue(
  value: Numeric,
  roundingMode: BigNumber.RoundingMode = BigNumber.ROUND_FLOOR,
): string {
  return safeBN(value).toFixed(QUOTE_DISPLAY_DECIMALS, roundingMode);
}
```

于是「这个数该往哪边舍」这个**语义决策**被降级成「每个 callsite 自己记得传」。编译期零保证，ESLint 拦不住，review 必漏。

已漏过三次，全是同一个模具压出来的：

| 票 | 症状 |
| --- | --- |
| [SIGLA-224](https://linear.app/forsigner/issue/SIGLA-224) | 持仓面 entry / liq / value / PnL 走 FLOOR，与官方差一分。修法是建具名契约 `formatOfficialQuoteValue` = HALF_UP |
| [SIGLA-725](https://linear.app/forsigner/issue/SIGLA-725) | mobile 持仓卡 Margin 列漏接该契约 |
| [SIGLA-726](https://linear.app/forsigner/issue/SIGLA-726) | Trade History 三列漏接该契约 |

三次都是「建了正确的门、但下一个 callsite 没走门」。**没人主动选过 FLOOR，都是忘了传。**

### 现存量（2026-09-17 实测，非测试文件）

| 指标 | 数 |
| --- | --- |
| `formatQuoteValue*` callsite | 66 |
| 其中显式传 rounding mode | 9 |
| **静默吃 FLOOR 默认值** | **57** |
| 手搓 `toFixed(N)` / `toFormat(N)`（web 139 / mobile 38 / contexts 39） | 216 |
| 裸 `BigNumber.ROUND_*`（web 54 / mobile 8 / contexts 55） | 117 |
| 并行的 `formatUsd` 实现 | **6**（web ×3、mobile ×2、portfolio context ×1） |
| 私有 `QUOTE_DISPLAY_DECIMALS = 2` 副本 | **3**（perps 导出、spot/outcome 各自藏一份） |

### rounding 方向的事实源

官方 HL 文档不描述 UI rounding，按根 `CLAUDE.md`「文档没写明的边界 → 写 spike 实测」处理。[`docs/spikes/hl-display-rounding/FINDINGS.md`](../spikes/hl-display-rounding/FINDINGS.md) 结论：**官方 HL 前端全线 `ROUND_HALF_UP`**，已否证 FLOOR / CEIL / HALF_EVEN / ROUND_DOWN / ROUND_UP（Margin / Liq. Price / Funding / Oracle / 24h Volume / Open Interest 六字段）。

⚠️ 这条**同时证伪了 ADR-0052 目标设计里的「`Usdc` VO 内建 2dp floor」**——那句是在 spike 之前写的。

### ADR-0052 的重启触发条件已满足

0052 原文列了三条，逐条对账：

| 0052 写的触发条件 | 现状 |
| --- | --- |
| USDC 的解析/格式化**真开始碎片化**（`market.formatQuoteValue` 之外冒出多份并行实现） | ✅ 6 份 `formatUsd` + `SpotMarket.formatOrderBookQuoteValue` + `PerpMarket.formatOfficialQuoteValue` |
| 新增 context/壳导致 quote 维度**跨包重复**到 `formatQuoteValue` 收敛不住 | ✅ 3 份私有 `QUOTE_DISPLAY_DECIMALS`；spot / outcome 的 `formatQuoteValue` 连 rounding 参数都没有，FLOOR 写死在实现里 |
| 真出现**单位混用 bug**（price 当 size）逃过 lint 与测试进生产 | ❌ 未发生 |

两条满足。第三条未满足，这决定了本 ADR **只取 0052 目标设计的格式化那一半，不做 branded `Price`/`Size`**。

### quote 币不恒是 USDC（实测）

mainnet `spotMeta` 328 个 spot pair：

| quote token | pair 数 |
| --- | --- |
| USDC（token idx 0） | 311 |
| USDH（360） | 11 |
| USDT0（268） | 5 |
| USDE（235） | 1 |

非 USDC quote **确实存在**（17 个 pair，如 `@207` / `@209`），但**全部是 USD 稳定币**，2dp 展示在语义上仍成立。故：门可写死 2dp，但**不得假设 quote 币名是 `"USDC"`**——币名一律按市场读（`SpotMarket.quote` / `OutcomeMarket.quoteToken`），`apps/web/src/pages/trade/outcome/OutcomeOrderBookView.tsx:61` 那个 `?? "USDC"` 兜底要去掉。

## 决策

### 决策 1：quote 金额展示按**意图**分四门，零可选参数

USDC（及其余 USD-stable quote 币）展示有四种意图，方向要求互相冲突，不该共用一个带开关的函数：

| 意图 | 门 | 方向 | 为什么 | 样本 |
| --- | --- | --- | --- | --- |
| 镜像权威值 | `formatOfficialQuote` | HALF_UP | 我们是 HL 第三方客户端，只读字段必须与官方逐位一致，否则用户跨端对账就报警 | margin / PnL / notional / liq / 行情头 / 成交额 / 下单预览 Order Value · Margin Required（见 Addendum） |
| 容量上限 | `formatCapacityQuote` | FLOOR | 永不夸大可用量。显示 `$8.06` 但实际只有 8.057 可下，用户点 Max 就吃 reject | available / withdrawable / max size |
| 协议量化 | `formatWireQuote` | FLOOR | 真进 wire 或会被回填提交的数（Addendum 修正：px×sz 派生的预览不在此列） | estimatedFee（待复核，见 Addendum） |
| 输入回填 | `formatInputQuote` | FLOOR | **必须与容量门同向**，见下 | `NumberField` 的 `correct` / `display` |

**四个门全部零可选参数。** 选错从「静默数值偏差」变成「读代码就看出语义不对」。

🔑 **输入门方向不是「沿用现状」，是被容量门锁死的**。两者在同一个表单里对着同一笔钱，反向会互相拆台：

```
实际 available          8.057
  容量门 FLOOR 显示     $8.05
  用户手敲              8.057
  输入门 HALF_UP 回填   8.06   > 真实可用 → 提交吃 reject
  输入门 FLOOR 回填     8.05   ✓
```

即：**凡是会被用户提交回去的展示值，方向都不能向上**。这条同时解释了为什么「协议量化」门也是 FLOOR——三个 FLOOR 门共享同一条不变量，只有「镜像权威值」门因为不参与提交、纯只读对账，才能也必须取 HALF_UP。

这套分类法能解释既有的**正确**行为，不是硬套：`apps/web/src/pages/trade/order-form/PerpsOrderForm.tsx:303` 的 available 现在吃 FLOOR 默认值，在「容量上限」意图下恰好是对的，迁移后行为不变。

🔑 **「协议量化」门吞下了静默 FLOOR 里最大的一类**：`OrderConfirmDialog.tsx:98,303`、`TwapScheduleSummary.tsx:64`、`ConfirmSheet.tsx:295` 等下单预览值。判据是「用户点确认后真会提交的那个数」，不是「这个数最后长什么样」。代价明示：预览值与成交后的 Trade Value（已 HALF_UP）可能差一分，这是**被接受的**——两者是不同时刻的不同数，预览宁可少不可多。

### 决策 2：「镜像权威值」的权威源随 context 变，prediction 面**方向待实测**

「镜像权威值」门的判据是**「与该笔资产的权威源前端逐位一致」**，不是「与 HL 逐位一致」。这个区别在本仓库有实际后果：

[`contexts/prediction`](../../contexts/prediction/) 是唯一非-HL context（权威源 Polymarket，判官是 [docs.polymarket.com](https://docs.polymarket.com)）。而 `apps/web/src/pages/prediction/**` 有 **56 处**命中本 ADR 罩面——是 web 侧第二大面，仅次于 `pages/trade`。

[`docs/spikes/hl-display-rounding/FINDINGS.md`](../spikes/hl-display-rounding/FINDINGS.md) 实证的是**官方 HL 前端**全线 HALF_UP，对 Polymarket 面**零证据**。照搬等于凭印象——正是根 `CLAUDE.md` 判定为「默认错误」的那类推断。

故：

- 四门的**实现**与 quote 币无关，prediction 面照用同一套门，不另起炉灶；
- 但 prediction 面判为「镜像权威值」的那些列，**HALF_UP 这个方向必须先实测 Polymarket 前端**再迁移，方法照 `hl-display-rounding` spike（读 API 全精度 → 读官方 DOM → 复读 API 校时序）；
- prediction 迁移**单独一票、前置该 spike**，不进首批。在它落地前，prediction 面的命中留在闸的 baseline 里。

✅ **实测结论（2026-10-08，SIGLA-740）：与 HL 一致。** Polymarket 前端持仓价值 / 未实现与已实现盈亏 / 成本四字段均为最近邻舍入，FLOOR / CEIL / ROUND_DOWN / ROUND_UP 全否证，prediction 面镜像列照用 `formatOfficialQuote`，不触发下面的「按市场取方向」分支。证据见 [`docs/spikes/polymarket-display-rounding/FINDINGS.md`](../spikes/polymarket-display-rounding/FINDINGS.md)（HALF_UP 与 HALF_EVEN 在该面样本中不可分，成交额字段不足以定论）。

📌 反过来说：若实测出 Polymarket 方向与 HL 不同，**不新增第五个门**——改成「镜像权威值」门按市场取方向，方向仍由市场实体提供、不回落成 callsite 可选参。这条约束要写进那张 spike 票的 AC。

### 决策 3：落点 = `packages/shared-kernel`，四个具名自由函数

四门住 `packages/shared-kernel/src/money/`，走 `.` 门导出。按 ADR-0102 四桶判据：**纯展示、无领域不变量、跨 context 复用**（perps / spot / outcome / portfolio 四家现在各搓一份）→ 横向运行时复用 → `packages/`。

**留在各 context market entity 不动的**：`formatPrice` / `formatSize` / `roundToValidTick` / `floorHlSizeToLot` 及其同族。tick / szDecimals / HL 5 sig figs 是**领域不变量**，上浮 kernel 就违反 ADR-0102 判据本身。

各 Market entity 的 `formatQuoteValue*` 收成 kernel 四门的**转发壳**，可选参数删光；`SpotMarket.formatOrderBookQuoteValue`（整数 + HALF_UP）是盘口专用口径，保留但改为显式调用 kernel 门后再取整，不再自己写 `ROUND_HALF_UP`。

### 决策 4：千分位是三门的**内建**，带号是**正交装饰**

现状 `PerpMarket` 上有 4 对 `xxxFormatted` 孪生（`:154` / `:264` / `:314` / `:358`），portfolio 另有 `formatSignedUsd` / `formatSignedPercent`。四门 × 千分位 × 带号 = 16 个导出，等于把「该用哪个」重新做成一道静默选择题——同一类病。

裁定：

- **三个展示门（official / capacity / wire）恒带千分位**，`xxxFormatted` 孪生全删。理由：这三门的 callsite 近乎 100% 要千分位。
- **`formatInputQuote` 不带千分位**，返回可被 `parse` 读回的裸串。输入框的 `display` 侧（如 `OrderBasisInput.tsx:68`）套正交装饰 `withThousands(...)`——`correct` 与 `display` 对同一个值要两种形态，这是输入门独立成门的第二个理由。
- **带号走正交装饰 `withQuoteSign(formatted, value)`**，不进门名。PnL 是「镜像权威值 + 符号装饰」，不是第五种意图。

导出面：4 门 + 2 装饰 = 6，替掉现在的 16 种组合 + 6 份 `formatUsd`。

### 决策 5：ESLint 闸，baseline 冻结存量 + 新增即 error

加 `tooling/eslint-rules/quote-format-gate.mjs`（error 级，与三条铁律同机制，规则实现照 `headless-render-derivation.mjs` 形态）。

**罩面**：`apps/**` 全域 + `contexts/**` 除 `domain/` 外。禁：

- `.toFixed(<digits>)` / `.toFormat(<digits>)`
- 裸 `BigNumber.ROUND_*`

**白名单**：`packages/shared-kernel/src/money/**`（门的实现本体）、`contexts/*/src/domain/**`（合法金融算术层，szDecimals / tick 计算住这儿；该层 `toFixed(N)` 仅 6 处）。

**baseline**：生成 `tooling/eslint-rules/quote-format-gate.baseline.json` 冻结现存约 278 处命中（`toFixed/toFormat` 216 − domain 白名单 6 = 210，加 apps 侧裸 `ROUND_*` 62 及 contexts 非 domain 侧部分）。baseline 内的行不报，**新增的直接 error**。baseline 只减不增——CI 探针断言行数单调下降。

**非金额小数的出口**：闸按语法匹配，判不出「这个数是不是钱」。实测 `apps` 侧 177 处 `toFixed(N)` 里约 **37 处（21%）**是百分比 / ROE / 资金费率 / 杠杆 / 权重等**无量纲值**（`ratePercent.toFixed(4)`、`spreadPercent`、`multipliedBy(100).toFormat(2)`）。禁了却不给出口 = 迁移永远到不了零命中。故闸同批提供两个出口：

1. **`formatPercent(value, decimals)`** 住 kernel `money` 模块旁（无量纲值不属 quote 金额，但同属展示格式化）。`decimals` 是**必填**参数——本 ADR 禁的是「可选参数 + 默认值把语义决策藏起来」，不是禁一切参数；百分比位数随场景真在变（2 / 3 / 4 都有在用），且选错**不产生金钱偏差**，故必填显式传是正确形态。方向 `ROUND_HALF_UP`（无提交语义，纯展示）。
2. **`// eslint-disable-next-line <rule> -- <理由>`**，rule 实现要求 disable **必须带理由**，无理由的 disable 本身报错。

`apps/web/e2e/**` 一并进白名单——差分快照工具按定义就要手搓定长字符串。

🔴 **不上闸，改完还会长回来。** portfolio 的 `formatUsd` 用 `toFormat(2)`（= BigNumber 默认 HALF_UP）、trade 页用 FLOOR，同一个 `marginUsed` 两页曾经不一致，就是这么长出来的。而 SIGLA-727 开票到本 ADR 定稿之间，`toFixed(N)` 从 114 涨到 216、裸 `ROUND_*` 从 40 涨到 62——不上闸的增长率有实测。

选 baseline 而非「先 warn 后 error」：warn 在本仓库不是硬护栏，CI 不红 = 新 callsite 照样长，止血要等全部迁移完。baseline 让止血**立刻**生效，迁移可按 context 慢慢摊。

### 决策 6：`money/` 的定位修正

ADR-0052 顺带裁过「`money/` 名不副实（只有 `safeBN` 入口守卫，非值对象）」。本 ADR 后该模块**同时**是：入口守卫（`safeBN` / `Numeric`，ACL parse）+ quote 金额展示门（本 ADR 四门 + 二装饰）。`packages/shared-kernel/CONTEXT.md` 的词条相应更新。

## 被否决的方案

- **可选参数 + 默认值**（现状）：本 ADR 的病灶本身，三次线上差一分的模具。
- **单函数带 intent 开关**（`formatQuote(v, "official")`）：字面量参数漏传/拼错在编译期能拦一部分，但仍是「每个 callsite 做一次选择」，且 IDE 跳转看不出方向。具名函数让方向进符号名。
- **`Usdc` 值对象**（ADR-0052 目标设计原样）：接口窄实现深、顺带能接 branded `Price`/`Size`，是更完备的抽象。但 0052 三条重启触发条件只满足两条——**未满足的恰是单位混用那条**，而 VO 的主要增量价值正在单位安全。按 0052 自己的 YAGNI 论证，此刻只做有痛点的那一半。VO 留作后续，四门是它将来的**方法体**，不是竞争品。
- **不上 kernel、只清各 Market entity**：6 份 `formatUsd` 与 3 份 `QUOTE_DISPLAY_DECIMALS` 收不拢，0052 的两条触发条件迁移后依然成立。
- **闸只 warn**：见决策 5。
- **迁移与闸同批落一个 PR**：~278 处改动铺满全仓金额展示面，testnet 回归面不可控，且违反「先拆票再开工」。

## 影响

- 新增：`packages/shared-kernel/src/money/` 四门 + 二装饰 + 单测（每门锁方向的表驱动用例，含 `.005` 边界）。
- 修改：各 Market entity 的 quote 格式化方法收成转发壳、可选参数删光；6 份 `formatUsd` 与 3 份私有 `QUOTE_DISPLAY_DECIMALS` 删除；callsite 按意图改门。

  🔴 **迁移面的质量在壳里，不在 context 里**（实测，非测试文件、排除 `domain/` 白名单）：

  | 区 | 命中 |
  | --- | --- |
  | `apps/web`（trade 89 / prediction 56 / portfolio 17 / vaults 14 / 其余 ~59） | **235** |
  | `apps/mobile`（trade 31 / portfolio 14 / `platform/format` 11 / 其余 18） | **74** |
  | 七个 context 合计（portfolio 26 / perps 21 / vaults 4 / spot 3 / staking 3 / outcome 2 / prediction 1） | **60** |

  两点后果：① 涉事 context 是 **7 个**不是 4 个（vaults / staking / prediction 同样在用）；② 拆票**不能按 context 切**——那会让 `pages/trade` 那 89 处无处安放。切法见「落地序」。
- 新增闸：`quote-format-gate.mjs` + baseline + 捕获率 fixtures。
- 行为变更面：**静默 FLOOR 的 57 处中，判为「镜像权威值」的那些会从 FLOOR 变 HALF_UP**（即差一分修复），其余零行为变更。每处迁移前后都有确定期望值，故大头是机械替换。
- 签名活路径（下单确认框金额）触及展示层，按根 `CLAUDE.md` 现状约束，web 与 mobile **各自** testnet QA 跑通方可上生产。

## 落地序（按层切，实现票见 SIGLA-727 的 blocking 子票）

| 票 | 面 | 量 | blocked by |
| --- | --- | --- | --- |
| SIGLA-734 | kernel 四门 + 二装饰 + 单测 | 新增 | — |
| SIGLA-735 | ESLint 闸 + baseline + 捕获率 fixtures + `formatPercent` | 新增 | — |
| SIGLA-736 | 七个 context 全部收成转发壳、删私有副本与 `formatUsd` | 60 | 734 |
| SIGLA-737 | `apps/web` trade 面（`pages/trade`） | 89 | 734 |
| SIGLA-738 | `apps/web` 其余（portfolio / vaults / earn / 零散，**不含 prediction**） | ~47 | 734 |
| SIGLA-739 | `apps/mobile` 全部 | 74 | 734 |
| SIGLA-740 | Polymarket rounding 方向 spike + `pages/prediction` 迁移 | 56 | 734 |

SIGLA-734 无 callsite 变更、零行为风险，是迁移票全部的前置。SIGLA-735 不 blocking 于任何票、可与迁移并行，**落地即止血**（新 callsite 再也长不出来），存量按票慢慢摊。

price 侧另有设计票 **SIGLA-741**（见「未决」）。

两处切法理由：

- **SIGLA-737 从 web 里单拎出来**：`pages/trade` 是签名活路径，按根 `CLAUDE.md` 现状约束要 testnet QA 跑通才能上生产。不与低风险页混进同一个 PR，避免整批被一处回归卡住。
- **SIGLA-740 单列且带 spike 前置**：见决策 2，prediction 的方向无实证，不能照搬 HL 结论。

## 未决（留给实现票，不阻塞本 ADR）

- **price 侧**的 `roundingMode` 可选参同构地有病，但方向判据不同（liq price 按 spike 是 HALF_UP，下单价按 tick 是 side-aware）。本 ADR 只裁 quote 金额；price 侧按同一套「意图具名、零可选参」形态另开票（SIGLA-741），门留在 entity 内不上浮。**这不是理论风险**：SIGLA-224 当年修的就含 liq price，price 侧已被同一个漏接模具咬过一次。
  波及面比 quote 大一档，且模具已跨 context 复制：`PerpMarket` 5 个（`:132` / `:140` / `:152` / `:162` / `:230`）+ `SpotMarket.formatPrice`（`:139`，注释自认「对齐 `PerpMarket`」），`OutcomeMarket.formatPrice` 则是零参硬编码的第三种形态。256 处非测试 price callsite 中仅 7 处显式传 mode。

## Addendum（2026-10-09，[SIGLA-1093](https://linear.app/forsigner/issue/SIGLA-1093)）：下单预览 Order Value / Margin Required 改归「镜像权威值」门

**修正决策 1 表中「协议量化」门的样本归属，四门结构不变。**

决策 1 把「下单 orderValue / margin delta 及其确认框预览」划进「协议量化」FLOOR 门，理由是「凡是会被用户提交回去的展示值，方向都不能向上」。这条判据本身成立，但**套错了对象**：order action 的 wire 字段只有 `p` / `s`（[Exchange endpoint · Place an order](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#place-an-order)），Order Value 与 Margin Required 是 px×sz（÷ 杠杆）派生的**只读预估**——从不进 wire，也不会被用户回填提交。它们满足的是「镜像权威值」门的判据：与官方前端逐位一致。

实测（testnet，官方与 Sigla 同输入双读，三轮审计 + 本票）：

| 面 | 精确值 | 官方 | 旧 Sigla（FLOOR） |
| --- | --- | --- | --- |
| perps Market SOL 1 @ 118.95 / 10x · Margin Required | 11.895 | `11.90` | `11.89` |
| perps Limit 106.18 × 0.1 · Order Value | 10.618 | `10.62` | `10.61` |
| perps Stop Limit 133.30 × 0.15 · Order Value / Margin | 19.995 / 1.9995 | `20.00` / `2.00` | `19.99` / `1.99` |
| spot Limit PURR/USDC 0.14995 × 100 · Order Value | 14.995 | `15.00` | `14.99` |

精确值第三位 < 5 的对照样本两站一致，方向 = HALF_UP，与 [`hl-display-rounding` spike](../spikes/hl-display-rounding/FINDINGS.md) 的全线结论同向。

**修正后的判据**：「协议量化」门只收**真进 wire 或会被回填提交**的值；px×sz 派生的只读预估归「镜像权威值」门，**不论它出现在下单面板还是确认框**。同一笔单 footer 与确认框的同名值必须走同一门、逐位相同——决策 1 里「预览宁可少不可多」只在值会被提交时成立，这里不成立。

迁移面（web + mobile 两壳同批，按「两壳共享同一 ADR 分类」不留分叉）：

- perps：下单 footer、Scale 阶梯摘要、确认框（web `OrderConfirmDialog` / mobile `ConfirmSheet`）的 Order Value 与 Margin Required（含 margin delta）；mobile 下单摘要与下单按钮副标的名义额。
- spot：下单 footer、Scale 摘要、确认框的 Order Value（上表 spot 行实测为前提）；mobile 下单按钮副标的名义额与 perps 共用同一判定（`orderSubmitSubtitle`），同口径一并切。

**不动**：容量门（Available / Max / withdrawable，两站同口径 FLOOR，实测 availableToTrade 10487.449 两站都印 `10,487.44`）、输入回填门、outcome / prediction 面（决策 2）。estimatedFee 与出入金 fee / net 仍留在「协议量化」门——它们同样不是 wire 字段，门选择需各自同刻双读后另行复核，不在本 Addendum 范围。

决策 1 表已就地改：「协议量化」行样本只剩「estimatedFee（待复核）」，「镜像权威值」行样本补「下单预览 Order Value / Margin Required」；决策 1 正文里「协议量化门吞下下单预览值」一段以本 Addendum 为准。

## Amendment（2026-10-10，[SIGLA-1109](https://linear.app/forsigner/issue/SIGLA-1109)）

决策 4 第二条里「输入框的 `display` 侧套正交装饰 `withThousands(...)`」作废：**输入框恒为裸串**（聚焦 / 失焦一致），`display` 只做精度投影（tick 对齐 / `formatInputQuote` / lot 截断），不加千分位。千分位只属于三个只读展示门（footer / 确认弹窗 / 行内标签）。

依据：官方 HL 输入框一律裸串（2026-10-07 两站同刻实测：USDC 档 % 反填官方 Size 框 `52450.27`、footer `52,449.10 USDC`）；原写法让失焦的 Size / 价格输入框显示 `12,345.60`。`formatInputQuote` 返回裸串、输入门独立成门这两点不变。
