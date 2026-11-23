---
status: accepted
date: 2026-06-18
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0085-tradingview-widget-resident-instance-in-place-inputs
codified_in: []
---

# 统一交易 Surface：app 层面板装配，context 包降级为面板发布者

> ⚠️ 路径注记：本文中的旧壳路径（`apps/web/src/app/*` / `apps/mobile/src/{auth,components,…}` 等）已按 [ADR-0053](./0053-shell-directory-structure-role-buckets.md) 目录重排——换算见其「路径追溯」表；正文保持历史原貌不改写。

{NOTE_TEXT}

## Status

accepted（2026-06-18，`/grill-with-docs` 会话产出）

**2026-07-26 修订（`.scratch/chart-inplace-symbol-switch/` 票 03，[ADR-0085](./0085-tradingview-widget-resident-instance-in-place-inputs.md) D7）**：装配形态从**落地后漂移出的**「按 kind 返回 `PerpSurface` / `SpotSurface` / `OutcomeSurface` 三个组件」收回到本 ADR 原本写的「一份 `TradeLayout` + kind 槽位」，并补上一层 kind 绑定件：

- `UnifiedTradeSurface` 稳定渲染一份 `TradeLayout`，槽位内容按 kind 取（`buildSlots`）。
- 各 kind 的 hooks 收进**条件渲染的绑定件** `PerpChartBinding` / `SpotChartBinding` / `OutcomeChartBinding`（自身 render null），把符号 / 叠加层 / 就绪度发布到壳局部 `tradeSurfaceStore`；chart 槽是共享的 `TradeChartHost`。
- 未就绪的 guard 从「整页 return」改成「盖遮罩」。

**动因是图表实例跨 kind 保活**：TradingView 跑在 iframe 里，iframe 一旦 reparent 就重载 ⇒ 图表容器的 React 树位置必须恒定；三个 Surface 是**不同组件类型占同一树位置**，切 kind 时 React 卸载整棵子树，图表跟着重建（HL 官方实测 perp→spot 是 0 次 DOM mutation）。三者结构本就近乎同构（同一个 `TradeLayout` + 不同槽位，perp 多 `favoriteBar` 与 `account`），塌成一份不损失能力。

本 ADR 其余结论（`kind` 槽位化装配、`useTradeUrlSync` 单 hook、`AccountActivityView` 按 kind 过滤 tab、context 包不导出 Surface）不变。

**2026-08-27 修订（SIGLA-393）**：统一外壳进一步从 widgets 的 desktop-only
`TradeLayout` 收回 app 层 `ResponsiveTradeLayout`。它稳定持有一份 chart slot，desktop / compact
只重排或显隐其余 slot；不再渲染 `MobileTradeLayout` / `MobileSpotTradeLayout` 第二棵树。
这是页面装配而非横向 widget，物理落点遵守 ADR-0010/0053；原 `@sigla/widgets/TradeLayout`
在失去消费者后删除。具体断点与翻案依据见 ADR-0021 Addendum、ADR-0085 D7 Addendum。

**修正 ADR-0025**：原 Consequences 一节「spot / outcome context 落 UI 时各自发布 `TradeSurface`」不再适用——context 包改为发布单体面板，Surface 装配上移 app 层。其余 ADR-0025 结论不变。

配套 [ADR-0024](./0024-trade-single-coin-namespace-splat-url.md)（coin 命名空间 URL）、[ADR-0025](./0025-classify-market-in-shared-kernel-app-dispatch.md)（`classifyMarket` 派发）、[ADR-0010](./0010-context-ui-internal-layout-and-page-boundary.md)（整页归 app）。

## 决策

**`/trade` 路由渲染唯一的 `UnifiedTradeSurface`**，由 app 层按 `kind`（`"perp" | "spot"`）拼装市场专属面板（chart / orderbook / header / 下单区），共享外壳（`TradeLayout` 栅格 / `AccountActivityView` / `SymbolSelectorTrigger` / URL↔store 双向同步）只写一次。`@sigla/perps` 和 `@sigla/spot` **不再导出完整 Surface**，降级为面板发布者。

### 统一外壳结构

```tsx
// apps/web/src/app/trade/surfaces/UnifiedTradeSurface.tsx
function UnifiedTradeSurface() {
  const kind = resolveTradeSurfaceKind(coin)   // "perp" | "spot"
  useTradeUrlSync(kind)                         // 唯一 URL↔store sync hook

  return (
    <TradeLayout
      favoriteBar={kind === "perp" ? <FavoriteBar /> : null}
      header={kind === "spot" ? <SpotMarketHeaderView /> : <MarketHeaderView />}
      chart={kind === "spot"  ? <SpotKlineWidget />      : <PerpsKlineWidget />}
      market={kind === "spot" ? <SpotOrderBookView />    : <OrderBookView />}
      form={kind === "spot"   ? <SpotOrderForm />        : <PerpsOrderForm />}
      positions={<AccountActivityView kind={kind} />}
      symbolSwitcher={<SymbolSelectorTrigger kind={kind} />}
      mobileLayout={<MobileTradeLayout kind={kind} />}
    />
  )
}
```

`TradePage` 变为纯派发壳，不再 branch Surface：`return <UnifiedTradeSurface />`。

### URL↔Store 同步：`useTradeUrlSync(kind)`

单 hook 取代原有的 `useTradePairUrlSync`（perps）+ `useSpotPairUrlSync`（spot）：

- **Inbound**（URL → store）：读 splat → `kind === "spot"` ? `selectSpotMarket(coin)` : `selectMarket(coin)`。
- **Outbound**（store → URL）：订阅当前 `kind` 对应的 store（`subscribeActiveMarket` 或 `subscribeActiveSpotMarket`），coin 变化时 `navigate(buildTradeUrl(coin))`。`kind` 切换时重建 subscription，防止跨类型 URL 互串。

### AccountActivityView：`kind` 控制可见 tab

同一个组件，`kind` prop 决定哪些 tab 渲染：

| Tab | perp | spot |
|---|---|---|
| Balances | ✓ | ✓ |
| Positions | ✓ | — |
| Open Orders | ✓ | ✓ |
| TWAP | ✓ | — |
| Trade History | ✓ | ✓ |
| Funding History | ✓ | — |
| Order History | ✓ | ✓ |

### SymbolSelectorTrigger：`kind` prop + 双 store 感知

接收 `kind` prop（由外壳传入），按 `kind` 读对应 `useActiveMarket`（perps）或 `useActiveSpotMarket`（spot）显示名；`onSelectCoin` 内部 `classifyMarket(coin)` 后调对应 store action。Trigger 住在 `apps/web`，import `@sigla/perps` + `@sigla/spot` 无架构违规。

### `@sigla/spot` Published Language 变更

| 操作 | 导出项 |
|---|---|
| 新增 | `SpotOrderForm` |
| 新增 | `SpotOrderBookView` |
| 新增 | `SpotMarketHeaderView` |
| 新建并新增 | `SpotKlineWidget`（封装 `LazyTradingViewKlineWidget + getSpotCandleFeed()`，类比 `PerpsKlineWidget`） |
| 删除 | `SpotTradeSurface` / `SpotTradeSurfaceProps` |

`@sigla/perps` 同样删除 `PerpsTradeSurface` 导出。

## 背景与依据

原架构（ADR-0025 Phase 1 落地）在 `TradePage` 按 `classifyMarket` 分支，渲染 `PerpsTradeSurfaceAdapter` 或 `SpotTradeSurfaceAdapter`——两棵完全独立的 Surface 树。代价是：

- **外壳重复**：`TradeLayout` 栅格、`AccountActivityView`、`SymbolSelectorTrigger` 各实例化两份，任何外壳改动要动两处。
- **跨 Surface 导航断层**：SymbolSelector 选中 spot coin 后调 `selectMarket`（perps store），而 `SpotTradeSurfaceAdapter` 没有挂 perps URL sync hook——切交易对实际失效（已复现 bug）。
- **AccountActivity 出现分叉**：`AccountActivityView`（7-tab）+ `SpotAccountActivityView`（2-tab stub），后者是 dead path。
- **结构性矛盾**：`/trade` 是单路由，用户在 SymbolSelector 里自由穿越 perps / spot，`kind` 是运行时动态值；分两棵树等于把动态分类硬编码成静态树结构。

## 考虑过的方案

- **保留两棵 Surface 树，仅修复 SymbolSelector bug（共用 AccountActivityView）**：仍是治标——外壳重复问题未解，下次加 Outcome 时再复制一遍。
- **context 包继续导出 Surface，app 层提取公共 chrome wrapper**：账户层 + 布局仍在各 Surface 内实例化，只是套了一层壳；`kind` 动态切换时两棵 Surface 树同时存在于 DOM（或需要 key 强制卸载），无实质改善。
- **新建 `features/trade` 跨 context 装配包**：装配职责已明确归 `apps/web`（ADR-0010），不需要新包；新包只会引入额外的跨 context 耦合层，违反三桶判据。

## Consequences

**立即删除的死代码：**
- `apps/web/…/surfaces/SpotTradeSurfaceAdapter.tsx`
- `apps/web/…/surfaces/PerpsTradeSurfaceAdapter.tsx`（改为 `UnifiedTradeSurface.tsx`）
- `apps/web/…/components/SpotAccountActivityView.tsx`
- `apps/web/…/hooks/useSpotPairUrlSync.ts`

**需新建 / 改动：**
- `@sigla/spot`：新建 `SpotKlineWidget`；补齐三个面板导出；删除 `SpotTradeSurface` 导出。
- `@sigla/perps`：删除 `PerpsTradeSurface` 导出（组件可保留内部，待观察是否完全死代码）。
- `apps/web/…/surfaces/UnifiedTradeSurface.tsx`：新建，承接两个 Adapter 的装配职责。
- `apps/web/…/hooks/useTradeUrlSync.ts`：新建，合并两个 URL sync hook。
- `apps/web/…/components/AccountActivityView.tsx`：加 `kind` prop + tab 过滤逻辑。
- `apps/web/…/SymbolSelector/SymbolSelectorTrigger.tsx`：加 `kind` prop，import 双 context，修复跨类型导航 bug。
- `apps/web/…/AGENTS.md`：更新目录结构说明。

**Outcome 扩展路径**：新增 `kind === "outcome"` 分支时，只需在 `UnifiedTradeSurface` 加一列 slot 值 + `AccountActivityView` 加 tab 过滤规则，不需要新建第三棵 Surface 树。
