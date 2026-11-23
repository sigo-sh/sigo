---
status: accepted
date: 2026-06-16
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 交易页移动端 = 独立布局树（useIsMobile 分叉），复用 published 面板

> ⚠️ 路径注记：本文中的旧壳路径（`apps/web/src/app/*` / `apps/mobile/src/{auth,components,…}` 等）已按 [ADR-0053](./0053-shell-directory-structure-role-buckets.md) 目录重排——换算见其「路径追溯」表；正文保持历史原貌不改写。

{NOTE_TEXT}

## Status

accepted（2026-06-16，移动端适配 grilling 产出）。

**2026-08-27 Addendum（SIGLA-393，supersede 本文「独立布局树」决策）**：响应式 web
交易页改为一份 app 层 `ResponsiveTradeLayout` React/DOM 树；唯一 `TradeChartHost` 在
desktop / compact 与 perp / spot / outcome 之间保持同一路径。perps 的 compact tier 扩到
`<=1000px`，`1001px+` 仍为 desktop 三栏；spot / outcome 仍只在原 `<768px` mobile 范围
进入各自既有视觉形态。desktop resize hooks 可以常驻，但 compact 不渲染其 handle，也不让
隐藏的 desktop 下单面板继续挂载。下单仍复用 `PerpsOrderForm`，perps compact 入口仍为底部
Buy/Sell + drawer。

翻案原因是 [ADR-0085](./0085-tradingview-widget-resident-instance-in-place-inputs.md) D7 的
iframe 约束：不同布局树即使渲染同名 host，切断点或跨 kind reparent 仍会重建 TradingView。
SIGLA-393 同时证明三栏在 1000px 不具备最小可用容量（整页横溢出、TWAP 输入被压扁）。
本文以下正文保留为历史背景；实现与后续扩展以本 Addendum 为准。

## 背景

交易页 `apps/web/src/app/trade` 此前只有桌面形态：`TradeLayout` 的核心是 3 套
可拖拽 resize（chart 高度 / orderbook 宽度 / form 宽度，`useResizable*` + localStorage）
+ 多列栅格。要做移动端（参考 Hyperliquid 官方移动端 UI：紧凑对头 + 图表/盘口/成交
分段切换 + 持仓区 + 底部常驻 Buy/Sell）有两条路：

- **纯响应式 CSS（Tailwind 断点）**：不分叉组件树，在现有 `TradeLayout` 与各面板里
  加 `max-md/md:` 重排。
- **独立移动布局树**：顶层按视口二选一渲染，桌面那套一行不动。

同时所有交易面板（`MarketHeaderView` / `PerpsKlineWidget` / `OrderBook` /
`RecentTradesView` / `AccountActivityView` / `AccountSummaryView` / `PerpsOrderForm`）
已是 `@sigla/perps` 的 Published Language，且都是流式宽度 / 自适应高度。

## 决策

1. **移动端走独立布局树**：`TradePage` 顶层 `useIsMobile()`（`@sigla/uikit`，viewport
   768px 响应式）二选一渲染 `TradeLayout`（桌面）/ `MobileTradeLayout`（移动）。
   **数据接线（`useTradePairUrlSync` / `useActiveMarketReconciler` / `useActiveMarket`
   / loading fallback）留在共享父层 `TradePage`**，只有布局分叉——桌面 resize 那套
   零改动。
2. **移动端零业务 UI 重写，全部复用 published 面板**：`MobileTradeLayout` /
   `MobileOrderBar` 是 `app/trade` 薄壳装配（ADR-0010），只摆放 perps 面板，不写
   金融公式 / 派生 / 校验。为喂移动端扁平三段 `[图表|盘口|成交]`，perps index 新增
   导出两个既有子组件 `OrderBook` + `RecentTradesView`（有真实消费方，符合 index 纪律）。
3. **下单走底部常驻 Buy/Sell bar + vaul drawer**：底部 `fixed` 一对 `BuyButton/SellButton`，
   点击 `setDraft({ side })` 预选方向 + 开 drawer，drawer 内复用 `AccountSummaryView`
   （顶）+ `PerpsOrderForm`（原样，自带提交按钮）。最终提交仍由表单内部按钮完成——
   `PerpsOrderForm` 零改动。
4. **范围边界**：本次仅交易页主体 + 底部 Buy/Sell bar。全局 `Header` 与底部全局
   导航的移动适配**不在范围内**（另开 issue）。移动端不渲染 `FavoriteBar`；
   `MarketHeaderView` 原样复用（6 个统计 chip 在窄屏横向滚动）。

## 为什么（real trade-off）

- **桌面 resize 逻辑在移动端纯属负债**：纯响应式 CSS 要么把 3 套 `useResizable*`
  连同 localStorage 带进移动端死跑、要么侵入式拆它——后者大改桌面活路径，违背
  最小变更。独立树让桌面那套**构造性不受影响**，移动端只挑需要的面板重新摆。
- **为什么不改 published 面板做移动变体**：所有面板已流式宽度 / 自适应高度，移动端
  靠**装配差异**（容器、分段、drawer）就能成形，无需给 `PerpsOrderForm` /
  `MarketHeaderView` 加 `variant` 分支——分支会把移动关注点漏进 context 包，且两端
  共享一份业务 UI 正是单一事实源的收益。新增的只有 2 个子组件出口（装配粒度需要），
  不是新业务 UI。
- **为什么底部按钮只开 drawer、不驱动提交**：让 `PerpsOrderForm` 保持自洽（自带门控 /
  签名 / 确认 / TP-SL / footer），底部 bar 退化为「预选 side + 入口」。反例（重构表单
  收受控 side + 单提交按钮）要改 published 组件且回流桌面，爆炸半径大、收益仅省一次点击。

考虑过的备选：

1. **本决策（采纳）**：独立移动布局树 + 复用 published 面板 + 底部 drawer 下单。
2. **纯响应式 CSS**：改动深入 `TradeLayout` 与各面板内部、且须处理移动端无意义的
   resize 逻辑，blast radius 覆盖桌面活路径，弃。
3. **移动专属面板下沉 perps**（`MobileOrderForm` 等）：与桌面交互差异不足以另起业务
   UI，会制造双份提交 / 门控 / TP-SL 逻辑，违背单一事实源，弃。

## Consequences

- UI 装配 / 分支策略决策，非领域术语——不进 `CONTEXT.md`。
- perps Published Language 扩面 2 个出口（`OrderBook` / `RecentTradesView`）——这是
  「刻意发布」语义时刻，移动端是其首个消费方。
- 全局 `Header` 在窄屏可能溢出（本次范围外，已知），与底部全局导航一并留待后续 issue。
- 切换成本：移动端是独立子树，回退 / 重构不触碰桌面；日后若要收敛为单一响应式树，
  以本 ADR 为翻案起点。
