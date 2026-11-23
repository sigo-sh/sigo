---
status: accepted
date: 2026-06-11
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 永续图表叠加层：只读中立 props 投影 + marks/lines 机制分治

## Status

accepted（2026-06-11，`/grill-with-docs` 会话产出；订单线交互边界已由 [ADR-0039](./0039-interactive-chart-order-lines.md) 扩展）

成交标记的同步数组/ref与客户端按oid聚合已由 [ADR-0171](./0171-chart-marks-query-visible-window-server-aggregates.md) 部分 supersede，其余条款继续有效。

## 决策

永续交易页 TradingView K 线增加**图表叠加层（Chart Overlay）**——第一期五类：持仓线（开仓价 + 实时 PnL + 数量）、强平线、挂单线、TP/SL 线、B/S 成交标记。落地遵循以下分工与边界：

**中立 props 契约（绘制层，`@sigla/widgets`）**：`TradingViewKlineWidget` 新增三组**声明式、零业务语义的 presentation props**——`positionLine` / `orderLines` / `tradeMarkers`，类型是 widget 自己拥有的中立 shape（如 `ChartOrderLine { price: string; qty: string; label: string; tone: 'long' | 'short' | 'close' }`、`ChartTradeMarker { id; time; price; side: 'buy' | 'sell'; text }`）。**不出现 oid / coin / HL 协议字段**，不接 HL DTO。widget 只按 props 绘制，符合 ADR-0014「widgets 只接 props / 不持领域 / 不自取 HL 数据」。

**映射层（`features/perps`）**：`PerpsKlineWidget` composite 把既有读投影 **Open Order / Position / Fill** 映射成上述中立 shape 后经 props 注入。所有领域派生与金融算术（PnL / Order Value / 强平价格式化）在此用 **BigNumber** 算好、传**格式化字符串**给 widget（守金融硬规则）。数值口径沿用 `features/perps/CONTEXT.md`「持仓行数值口径」：PnL 随 mark price 逐 tick 重算并实时刷新持仓线文案，liq 采信 HL 权威 `liquidationPx`。三类叠加层均先按当前 PerpMarket `coin` 过滤。

**装配层（`apps/web/trade`）**：不变，只保留页面 slot。

**绘制机制分治**：

- **线（持仓 / 强平 / 挂单 / TP-SL）走 imperative reconcile**：widget 内部把声明式 props diff 成命令式 TV 对象（`createPositionLine` / `createOrderLine` / `setPrice` / `remove`），按稳定 key 增删改（挂单 `oid`、持仓 `coin`、标记 `oid`）。这是 `useEffect` 合法用途（同步外部命令式系统），封装在 widget 内一次写好。
- **B/S 成交标记走 datafeed `getMarks`**：datafeed 开 `supports_marks: true` 并实现 `getMarks(symbol, from, to, cb)`，TV 按可见时间范围主动回调、翻页缩放自动重拉；渲染为**圆形 + B/S 字母 + 可点 tooltip**，与 HL 官方同款。为不破 ADR-0014：widget 把注入的 `tradeMarkers` props 存入内部 ref，`getMarks` 闭包**从 ref 读已注入数据**并按范围过滤返回，props 变化时调 `chart.refreshMarks()`——datafeed **不自取**任何 HL 数据，fills 仍从 `features/perps` 经 props 单向流入。
- **成交标记按 `oid` 聚合（非按 fill `tid`）**：HL 撮合把一笔订单拆成多笔 sub-fill（各自独立 `tid` / 成交价，共享 `oid`）。`features/perps` 映射时按 `oid` 把 sub-fill 聚合成**一个**标记——size 求和、价格用 **VWAP**（`Σ(px·sz)/Σsz`，BigNumber）、time 取该单最新 sub-fill、side/dir 取组首（同 `oid` 必同 side）——对齐"一笔订单一个标记"的用户心智，避免市价单 sub-fill 在同一根 K 线堆成一柱。
  - **已知限制**：resting 限价单若跨多根 K 线分批成交（同 `oid` 但 sub-fill 时间分散），聚合到最新 sub-fill 时间会把早先进场点并入最新一根 bar，不单独成标记。市价单 / 平仓单 sub-fill 同瞬间，不受影响。后续若需精确复盘 resting 限价单进场点，可改按 `(oid, bar)` 分桶（getMarks 持有 resolution，分桶逻辑下沉 widget 侧），本期不做（YAGNI）。

**只读边界（历史第一期）**：第一期不接任何 mutation 回流（无拖价 modify / X 撤单 / 平仓按钮），与图表现有「零交互 MVP」定位一致。叠加层默认全显示，不做显示/隐藏开关（YAGNI）。后续订单线交互按 ADR-0039 的 callback 边界增量扩展，不改变本 ADR 的中立 props / marks-lines 分治。

## 为什么

- **效果要同 HL，逼出 marks 机制**：HL 官方那个圆形、带 B/S 字母、可点开看成交的标记，正是 TradingView `getMarks` 的标准渲染。`createExecutionShape` 出来的是箭头形态，对不上 HL，故淘汰——尽管它能与线共用一套 imperative reconcile、代码更统一。「同 HL」这一产品诉求压过了「机制统一」的工程偏好，于是接受 marks（datafeed）与 lines（imperative）**两套机制并存**的代价。
- **ADR-0014 把绘制层钉死成 props-only**：widgets 不能持领域、不能自取 HL 数据，所以「数据无关的中立 props + 映射留在 perps」是这条 ADR 下几乎唯一的合法形状；datafeed 的 marks 也必须经「props → ref → 闭包读」绕开自取。
- **金融硬规则**：PnL / Order Value / liq 的 BigNumber 运算只能在 `features/*` 非 ui / ui 映射层做，widget 只接格式化字符串，杜绝 widget 内裸算。
- **只读是因为当时 modify 未建模 + 现状定位**：ADR-0017 产出时 `features/perps` 明确「改单本期不建模」，且图表 header 交互已全 disable；强行做拖价改单要先在 perps 把 modify 领域建出来，scope 翻倍且越界，故第一期只读。后续是否补建交互边界见 ADR-0039。

## Consequences

- `@sigla/widgets` 新增 `positionLine` / `orderLines` / `tradeMarkers` props 与配套中立 presentation 类型；datafeed 由「纯 candles 只读」扩为开 `supports_marks` 并实现 `getMarks`；widget 内新增 line reconciler 与 marks ref/refresh 桥。
- `features/perps` 新增 Open Order / Position / Fill → 中立 shape 的映射（落在 `PerpsKlineWidget` composite 或其下 ui 映射函数）。
- **两套机制并存**是已知且接受的复杂度：线走 imperative、标记走 datafeed marks，各自标准清晰，但不共用一套 reconcile 心智。
- **后续走向全交互的前置**：要做 X 撤单复用已建模的 `cancel{}`、平仓复用已建模的 Market Close，经 callback props 回流即可（ADR-0014 允许 widgets 接 callback）；但**拖价改单（modify）必须先在 `features/perps` 建模**，是 full-interaction 的硬前置。
- ADR-0014 不被本 ADR 推翻，本 ADR 是它在「图表叠加层」场景的具体落地。
