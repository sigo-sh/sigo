---
status: accepted
date: 2026-09-17
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# price 展示与量化按意图分三门：删 `formatPrice` 可选参，写路径强制 side-aware

## Status

accepted（2026-09-17，[SIGLA-741](https://linear.app/forsigner/issue/SIGLA-741) 裁定）。裁定口径：**不背历史负担、不留技术债**——故写路径方向一并裁定，不做「只裁形态、方向另开票」的折中。

**姊妹 ADR：[ADR-0132](./0132-quote-display-four-intent-gates-zero-optional-params-rounding-guard.md)**（quote 金额四门）。0132 的「未决」节把 price 侧显式挂到本票；本 ADR 复用它的形态（意图具名 + 零可选参数），但**分类与落点都不同**，不是它的平移。

不与 [ADR-0102](./0102-directory-four-buckets-and-slicing-constitution.md)（四桶判据）冲突——落点判断正是照它做的，见决策 4。

## 背景

### 同一个模具的第四次

`PerpMarket` / `SpotMarket` 的 price 格式化是**可选参数 + `ROUND_FLOOR` 默认值**：

```ts
// contexts/perps/src/domain/entities/PerpMarket.ts:130
formatPrice(
  value: Numeric,
  roundingMode: BigNumber.RoundingMode = BigNumber.ROUND_FLOOR,
): string {
  return formatHlPrice(safeBN(value), this.szDecimals, "perp", roundingMode);
}
```

与 0132 裁掉的 quote 侧是同一个模具：语义决策降级成「每个 callsite 自己记得传」，编译期零保证。[SIGLA-224](https://linear.app/forsigner/issue/SIGLA-224) 当年修的就**含 liq price**——price 侧已被这个模具咬过一次。

### 现存量（2026-09-17 实测，非测试文件、排除 `dist/`）

| 指标 | 数 |
| --- | --- |
| price 门 callsite 合计 | **256** |
| 其中显式传 rounding mode | **7** |
| **静默吃 FLOOR 默认值** | **~249** |
| 带可选参的门（perps 5 + spot 1） | 6 |

对照 quote 侧当年是 66 处里 57 处静默——**漏接面大一个量级**，且模具已跨 context 复制：`SpotMarket.formatPrice:137` 的注释自认「对齐 `PerpMarket`」。

分区（用于拆票）：

| 区 | 命中 |
| --- | --- |
| `apps/mobile/src`（trade 62 / chart 15 / 其余 8） | 85 |
| `apps/web/src`（**全部在 `pages/trade`**） | 71 |
| `contexts/perps/src/application`（order 35 / position 8 / 其余 1） | 44 |
| `contexts/perps/src/infrastructure/exchange` | 10 |
| `packages`（chase 4 / widgets 3 / uikit 2） | 9 |
| `contexts/spot/src` | 9 |
| `contexts/portfolio/src` | 6 |
| `contexts/outcome/src` | 4 |

### 🔑 正解门早就存在，只是没人走

这是 price 侧与 quote 侧**最大的区别**：side-aware 的量化门已经实现、已经在 entity 上开好、已经有单测。

```ts
// packages/shared-kernel/src/price/HyperliquidPriceFormat.ts:132
// side="buy" → floor（结果 ≤ value）；side="sell" → ceil（结果 ≥ value）
export function roundHlPriceTo(value, szDecimals, side: "buy" | "sell", type)
```

`PerpMarket.roundToValidTick:331` / `SpotMarket.roundToValidTick:195` 是它的 entity 门，`side` **必填**。

全仓真 callsite 只有 **3 处**：`quickOrder.ts:75`、`chasePriceDecision.ts:41`、`chaseBoundary.ts:106`。

而 **48 处协议写路径**（`application/order` 35 + `infrastructure/exchange` 10 + spot 2 + outcome 1）走的是裸 `formatPrice()` = 静默 FLOOR、不分 side。最扎眼的一处，`side` 就在同一作用域里摆着：

```ts
// contexts/perps/src/application/order/submit/OrderSubmission.ts:718-726
: market.formatPrice(draft.price),        // ← FLOOR，没传 side
return {
  side: draft.side,                        // ← side 就在这
  triggerPrice: market.formatPrice(draft.triggerPrice),   // ← 同样 FLOOR
```

⇒ **病灶不是「缺 side-aware 设计」，是「两条门并存，写路径挑错了那条」。** 本 ADR 的主要动作因此是**删掉错的那条**，不是发明新的。

FLOOR 在写路径是**非对称**的：卖单向下取 = 成交价低于用户意图（少赚）；买单向下取 = 买得更便宜但可能不成交。前者是真实的用户损失。

### rounding 方向的事实源，分两种

🔴 **price 侧的方向问题不能整体交给 spike**，这与 quote 侧不同：

* **只读展示**的方向是**事实问题**——我们是第三方客户端，要与官方前端逐位一致。判官是 [`docs/spikes/hl-display-rounding/FINDINGS.md`](../spikes/hl-display-rounding/FINDINGS.md)：**官方 HL 前端全线 `ROUND_HALF_UP`**，已否证 FLOOR / CEIL / HALF_EVEN / DOWN / UP（六字段，含 **Liq. Price** 与 **Oracle** 两个 price 字段）。
* **写路径**的方向是**裁量问题**。HL 官方文档 [tick-and-lot-size](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/tick-and-lot-size) 只定义**什么是合法价**（≤5 sig figs 且 ≤ `MAX_DECIMALS - szDecimals` 位小数，perps `MAX_DECIMALS=6` / spot `8`；整数价永远合法），**不规定客户端把非法价规整到哪一边**。

⇒ 写路径方向**不做 spike**，理由记在此：官方前端在这件事上的行为是它自己的产品裁量，不是协议约束，拿它当判官等于把别人的裁量当事实。我们的判据是**不让规整本身损害用户**——即 `roundToValidTick` 已经写下的那条（buy → floor / sell → ceil）。

同理，**TP/SL 触发价方向也不 spike**：它属写路径（会真挂上链），判据是同一条裁量，见决策 1。

### 现有 entity 上已经两代 API 并存，且新一代自己不自洽

| 代 | 方法 | 方向 |
| --- | --- | --- |
| 旧（可选参） | `formatPrice` `:130` / `formatPriceFormatted` `:138` / `formatPriceForDisplay` `:149` / `formatPriceFormattedForDisplay` `:159` / `formatPriceAtDisplayDecimals` `:227`(private) | 默认 FLOOR |
| 新（零参具名） | `formatPositionPriceForDisplay` `:195` / `formatPositionPriceFormattedForDisplay` `:203` / `createPositionPriceFormatterForDisplay` `:211` / `formatPriceDeltaFormattedForDisplay` `:179` | 硬编码 HALF_UP |
| **夹缝** | `createPriceFormatterForDisplay` `:220` | **零参，但 `:224` 没传 mode → 静默 FLOOR** |

最后一行是本轮盘出来的新坑：它与 `createPositionPriceFormatterForDisplay` 名字只差 `Position` 一词，方向却相反，**且零参数的外观让人以为它已经收口**。

`SpotMarket` 同病：`formatPriceFormatted:145` / `formatPriceFormattedForDisplay:150` 都是零参外观，内部调 `formatPrice()` 吃 FLOOR。

## 决策

### 决策 1：price 按意图分**三**门，不是四门

| 意图 | 门 | 方向 | 为什么 |
| --- | --- | --- | --- |
| **镜像权威值**（只读展示） | `formatOfficialPrice` 及其 `ForDisplay` / `Formatted` 变体 | `HALF_UP` | 第三方客户端，只读字段必须与官方逐位一致，否则用户跨端对账就报警。方向由 FINDINGS 实测背书 |
| **协议量化**（写路径 + 输入回填） | `roundToValidTick(value, side)`（**已存在**） | side-aware：buy → FLOOR / sell → CEIL | 规整本身不得损害用户：买不比意图贵、卖不比意图便宜 |
| **派生价差**（Scale 步长等**除法**产物） | `formatPriceDeltaFormattedForDisplay`（**已存在**） | `HALF_UP` + 塌零回退 | 除法产物可小于该市场最小 tick，不是可提交价格；走 `formatPrice` 会 `RangeError` 崩整页 |

**三个门全部零可选参数**（`roundToValidTick` 的 `side` 是必填参数，不是可选开关——0132 已裁定「禁的是可选参数 + 默认值把语义决策藏起来，不是禁一切参数」）。

🔑 **为什么输入回填不独立成第四门**（与 0132 的 quote 侧不同）：

quote 侧的输入门要独立，是因为它与容量门**方向必须同向但形态不同**（裸串 vs 千分位）。price 侧的约束更强——回填值与最终提交值**必须是同一个数**：

```
用户输入            3000.123456   （非法：超 sig figs）
  输入框回填 X       3000.12
  提交时再规整 Y     3000.13       ← X ≠ Y ⇒ 用户看到的和签掉的不是一个价
```

⇒ 输入回填**必须复用写路径那一个门**，不能是「与它同向的另一个门」。两个门只要各自独立演进就会漂移，这是编译期拦不住的。

🔑 **TP/SL 触发价归「协议量化」，不归「镜像权威值」**。它会真挂上链，用户看到的触发价必须等于链上那个。此前票面把它归类含糊，这里定死。

🔑 **预估强平价归「镜像权威值」**。SIGLA-741 票面把它列为「方向未判」，这里判掉：它分两种来源，方向同为 `HALF_UP`——
① API 返回的 `liquidationPx`（持仓已开），是只读镜像，方向由 FINDINGS 的 **Liq. Price** 字段直接背书；
② 下单前我们自己算的预估值（仓位还不存在），是纯展示派生量、不进 wire、不会被提交回去，故按「与官方同口径展示」取 HALF_UP，与 ① 保持同向——同一个语义的数在开仓前后换方向，用户会以为价变了。
两者都不属「协议量化」：强平价不是我们提交的价，是协议算给我们的。

🔴 **D 类（图表轴 / 精度探针）本轮被证伪，不是独立一类**。`apps/mobile/src/screens/chart` 的 15 处经逐一核对，全是 last / high / low / markPx / order book level px / recent trade px / OHLC readout ——全部是只读镜像，归「镜像权威值」门。图表**轴刻度**用的是 `priceScaleDecimals`（算小数位），不经 rounding 门，不在本 ADR 罩面。

### 决策 2：删 `formatPrice` 的可选参 = **用类型系统当闸**，不新增 ESLint 规则

0132 的决策 5 为 quote 侧上了 `quote-format-gate.mjs` + baseline，因为那边禁的是 `toFixed(N)` / 裸 `ROUND_*` 这类**语法形状**，语法形状只能靠 lint 抓。

price 侧不同：病灶收敛在**一个方法的一个参数**上。把 `roundingMode` 参数**删掉**，TS 编译期立刻在每一处 `formatPrice(x, BigNumber.ROUND_HALF_UP)` 报错——比 ESLint 规则更硬、零维护、零 baseline、零 fixtures。

⇒ **本 ADR 不新增闸**。已有的 `quote-format-gate` 罩面不变（它禁的是 `toFixed`/`ROUND_*`，price 门内部实现在 `domain/` 白名单内，不受影响）。

具体到形态：

- `formatPrice` / `formatPriceFormatted` / `formatPriceForDisplay` / `formatPriceFormattedForDisplay` / `formatPriceAtDisplayDecimals`（private）**的 `roundingMode` 参数全删**；
- 这四个公开方法本身按意图**改名并入三门**——保留原名等于保留「这个门方向是什么」的猜谜；
- 已有的 `formatPositionPrice*` / `createPositionPriceFormatterForDisplay` 是「镜像权威值」门的**事实上的雏形**，**吸收进新门**（改名或直接成为新门本体），**不新增并行命名**；
- `createPriceFormatterForDisplay:220` 那个静默 FLOOR 的夹缝**删除**，callsite 改走镜像门的 formatter 工厂。

### 决策 3：infrastructure 层不再做规整，收窄为 `toWirePrice` 断言

`PerpsExchangeRepository` 的 10 处 `p: market.formatPrice(...)` 现在承担了两件不该混的事：**决定方向**（它没有 `side` 上下文，只能吃默认值）+ **序列化进 wire**。

裁定分层：

| 层 | 职责 | 门 |
| --- | --- | --- |
| `application/order` | **规整**（此处才有 `side`） | `roundToValidTick(value, side)` |
| `infrastructure/exchange` | **断言 + 序列化**，不合法就抛 | `toWirePrice(value)` |

`toWirePrice` 校验 `isValidPriceTick`，不合法 **throw**（不静默规整）——上游漏规整是 bug，应当在开发期炸出来，而不是被一个默认值悄悄兜住。这正是现有 48 处漏接能存活至今的原因。

`isValidHlPriceTick` 已存在（`HyperliquidPriceFormat.ts:105`，无副作用、不抛错），`toWirePrice` 是它的薄封装。

### 决策 4：落点仍在各 context 的 market entity，不上浮 kernel

继承 0132 决策 3 原文：tick / szDecimals / HL 5 sig figs 是**领域不变量**，上浮 kernel 就违反 ADR-0102 四桶判据本身。

三门住 `contexts/<ctx>/src/domain/entities/<X>Market.ts`，底层继续委托 `packages/shared-kernel/src/price/HyperliquidPriceFormat.ts`（那里的 `formatHlPrice` / `roundHlPriceTo` / `isValidHlPriceTick` 是无状态规则函数，不含市场状态，留在 kernel 是对的）。

### 决策 5：`OutcomeMarket` 补开量化门

`OutcomeMarket` 有 `isValidPriceTick:130` 却**没有** `roundToValidTick`，而 `OutcomeExchangeRepository.ts:89` 的写路径在用 `formatPrice`（该 entity 上是零参硬编码 FLOOR）。三个 context 的门要对齐，否则下一次复制模具的就是它。

## 被否决的方案

- **可选参数 + 默认值**（现状）：本 ADR 的病灶，与 0132 裁掉的是同一个模具。
- **只裁形态、方向维持 FLOOR**（写路径不动）：把已举证的非对称损害（卖单少赚）留在原地，且下一个人还要重走一遍举证。与「不留技术债」的裁定直接冲突。
- **为写路径方向跑官方前端 spike**：官方前端的规整方向是**它的产品裁量**，不是协议约束（文档明确不规定）。拿它当判官 = 把别人的裁量当事实，且要在官方站上做输入交互，踩 [`hl-comparison-browser.md`](../agents/hl-comparison-browser.md) 的「官方站只读、不发起写动作」边界。
- **新增 price 版 ESLint 闸 + baseline**：见决策 2，删参数后 TS 直接报错，闸是重复的机械。
- **输入回填独立成第四门**：见决策 1，与写路径门漂移是编译期拦不住的静默 bug。
- **infra 层保留静默规整兜底**：正是 48 处漏接能存活的原因。
- **门上浮 kernel**：违反 ADR-0102，0132 决策 3 已裁。

## 影响

- **行为变更面**：~249 处静默 FLOOR 中，判为「镜像权威值」的会从 FLOOR 变 HALF_UP（= 差一分修复，与 SIGLA-224 同类），判为「协议量化」的 48 处会从**无条件 FLOOR 变 side-aware**——**卖单价行为真变**（向上取到合法 tick）。
- 🔴 **签名活路径**：写路径 48 处全部在下单链路上。按根 `CLAUDE.md` 现状约束，web 与 mobile **各自** testnet QA 跑通方可上生产。
- **删除**：`formatPrice` 系列的 `roundingMode` 参数 6 处、`createPriceFormatterForDisplay` 1 个方法。
- **新增**：三个 context 各自的三门（多数是既有方法改名/吸收）+ `toWirePrice` + `OutcomeMarket.roundToValidTick` + 锁方向的表驱动单测。
- **dead code**：`formatPriceDeltaFormattedForDisplay`（perps / spot 各一份）当前 **0 callsite**，成因是 commit `f0c6f481d`「Scale Ladder 摘要删『价格步长』行」——它是刚变成的孤儿，不是历史遗留。

  ⚠️ **不要顺手删**：它防的是一类真风险——Scale 步长是 `end.minus(start).div(lastIndex)` 的**除法**产物，可小于该市场最小 tick（BTC `maxDp=1`，`90000.1→90000.2` 铺 3 档 → 步长 `0.05` → 走 `formatPrice` 截成 0 → `RangeError` 崩整页）。步长展示行一旦回归就需要它。

  🔴 附带澄清一个**不成立**的顾虑：盘口 spread（`ChartOrderBookView.tsx:111`）走 `formatPriceFormatted` 是**安全**的。spread 是两个合法价之**差**，恒满足 `maxDp` 且恒 ≥ 1 tick，`applyHlPriceRule` 截不成 0。「派生价差」门的适用判据是**除法产物**，不是「凡是差值」。

## 落地序（实现票见 SIGLA-741 的 blocking 子票）

| 票 | 面 | 量 | blocked by |
| --- | --- | --- | --- |
| [SIGLA-743](https://linear.app/forsigner/issue/SIGLA-743) | 三个 context 的 entity 三门定形 + 删可选参 + `toWirePrice` + `OutcomeMarket` 补门 + 单测 | 门本体 | — |
| [SIGLA-744](https://linear.app/forsigner/issue/SIGLA-744) | 写路径迁移（`application/order` 35 + `infrastructure/exchange` 10 + spot 2 + outcome 1），**签名活路径，单拎** | 48 | 743 |
| [SIGLA-745](https://linear.app/forsigner/issue/SIGLA-745) | `apps/web` `pages/trade` 展示面 | 71 | 743 |
| [SIGLA-746](https://linear.app/forsigner/issue/SIGLA-746) | `apps/mobile` 全部（trade 62 / chart 15 / 其余 8） | 85 | 743 |
| [SIGLA-747](https://linear.app/forsigner/issue/SIGLA-747) | `packages`（chase 4 / widgets 3 / uikit 2）+ `contexts` 展示残余（portfolio 6 / perps position 8 / spot 7 / outcome 3） | ~30 | 743 |

SIGLA-744 单拎的理由照 0132 拆 SIGLA-737 的先例：签名活路径要 testnet QA 跑通才能上生产，不与低风险展示面混进同一个 PR。它同时是**唯一归类为 bug 的实现票**——其余是形态整改，它是真实用户损害（卖单少赚）。
