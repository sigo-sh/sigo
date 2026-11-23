---
status: accepted
date: 2026-06-09
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0112-cross-platform-tradingview-candle-datafeed-module
codified_in: []
---

# 横向产品 Widgets 允许落在 packages

## Status

accepted（2026-06-09，`/grill-with-docs` 会话产出）

> ⚠️ **TradingView datafeed 的物理落点已被 [ADR-0112](./0112-cross-platform-tradingview-candle-datafeed-module.md) 部分 supersede**：Mobile 成为第二个真实消费者后，React-free 的 datafeed / resolution / history glue 改归 `@sigla/charting-library/datafeed`。本 ADR 对 widgets 的 UI、产品样式、marks 映射及 context 边界继续成立。

## 决策

`packages/` 不再只表示「横向技术底座」：允许新增 `@sigla/widgets` 这类**横向产品组件包**，承载跨业务 context 复用的产品级 UI widgets（如 TradingView K 线 widget、LeverageSlider、LongButton、ShortButton、DepthChart）。`features/<ctx>` 仍拥有 bounded context 的领域模型、状态机、读写 hooks 与不变量；`apps/web` 仍只做路由、整页拼装、全局 provider 组合。

`@sigla/widgets` 的边界：可以带产品语义与交易所 UI 形态，可以依赖 `@sigla/uikit`、`@sigla/shared-kernel`、`@sigla/charting-library`，也可以通过 props 消费各 context 的 published language 类型；但不拥有 context 领域不变量，不直接深 import `features/*/src/*`，不直接发 HL `/info` / `/exchange` / WS 请求，不承载下单、保证金、Builder Fee、Deposit 入账检测等 context-owned 状态机。Widgets 只接收 props / callbacks（如 `disabled`、`loading`、`label`、`onClick`、`riskTone`），允许局部 UI 状态（hover、open、dragging、resize），不自己调用 `usePlaceOrder` / `useTradingGate` / context mutation。需要 context 数据或动作时，由所属 feature 组装成 context-specific composite 后再交给 app 页面装配。

对 `@sigla/shared-kernel` 的依赖只允许使用中立类型和纯原语（如 `CandleFeed`、`Candle`、`CandleInterval`、`intervalToMs`、`Address`、`Numeric`）；禁止在 widgets 内调用绑定运行时的单例/工厂（如 `networkConfig`、`createCandleFeed`、`createInfoClient`、`HyperliquidTransport`）。以 TradingView K 线为例：`@sigla/widgets` 可持有 datafeed adapter 与 TradingView resolution 映射，但 `CandleFeed` 必须由具体 feature composite（如 `features/perps/ui`）创建或取得后传入。

Widgets 不承载金融/交易业务派生计算，只允许 presentation 级 reshape。例：`LeverageSlider` 负责视觉、拖动交互、刻度与 `value/min/max/step/onCommit` props；当前 market 的最大杠杆、风险约束、`updateLeverage` action 与 reject 映射归 `features/perps`。`LongButton` / `ShortButton` 只表达按钮 presentation，不拥有下单逻辑。`DepthChart` 可把调用方传入的 bids/asks levels 映射为图形坐标，但订单簿聚合精度、notional depth、下单预估、margin/risk 等业务派生归所属 feature/domain。

UI 依赖顺序：`@sigla/widgets` 内部必须优先复用 `@sigla/uikit/ui/*` 原语，不手写 uikit 已覆盖的 `button/input/select/dialog/table` 等基础控件。若缺少通用 primitive，补到 `uikit`;若是带产品语义的高阶组件，放 `widgets`。写 app/features UI 时先查 `uikit`，再查 `widgets`，避免各处重复实现 Long/ShortButton、DepthChart、LeverageSlider 等横向产品组件。

i18n 归属：`@sigla/widgets` 可拥有自己的 Lingui catalog（ID 前缀 `widgets.*`），只放 widget 自身的通用产品文案（如 `Long`、`Short`、`Depth`、`Leverage`、`Fullscreen`、`Loading chart`）。Context-specific 文案（如 Builder Fee 未授权、充值后才能开启交易、某市场风险限制）仍归所属 feature catalog，或通过 props 传入 label/description。app 侧 Lingui 中央 config 需要登记 widgets catalog 并参与 merge/check。

`@sigla/charting-library` 与 `@sigla/widgets` 分工：`charting-library` 只封装 TradingView vendor artifact（SDK export、vendor types、静态资源 copy path），不放 React 组件、datafeed adapter、HL/TV resolution 映射或产品样式。`widgets` 承载本仓产品 widget（如 `TradingViewKlineWidget`、`useTradingViewWidget`、`createTradingViewDatafeed`、`tvResolutionToHlInterval`、custom CSS/theme glue），并依赖 `charting-library`。

全局 shell 状态注入：widgets / features 不反向 import `apps/web` 的 theme/lang store。以 Perps K 线为例，`features/perps` 的 `PerpsKlineWidget` 接收 `theme`、`lang`、`loadingFallback` 等 props；`apps/web/trade` 从 app shell store 读取后注入。`@sigla/widgets` 同样只接 props，不读取 app store。

资产归属：品牌资产（如 logo）留 `apps/web`；feature 私有业务 icon 放 `features/<ctx>/src/ui/assets`;widgets 自身或多个产品组件复用的横向产品 icon 放 `packages/widgets/src/assets`。Feature/widgets 禁止 import `@/app/assets/*`。不为本决策发明通用图标库；基础图标仍由调用方传入或沿用现有 uikit Icon wrapper。

## 为什么

原 ADR-0007 Addendum 把 `packages/` 收窄成横向技术底座，能避免业务 context 被「共享库」吞掉，但对 K 线、深度图、Long/Short 按钮、杠杆滑块这类**跨产品复用、又明显有交易产品语义**的 UI 组件不够表达：它们不该留在 `apps/web`，也不必强行归到某个单一 feature。新增横向产品 widgets 分层后，`apps/web` 继续变薄，`features/*` 继续保有业务真源，复用型产品 UI 也有明确落点。

## Consequences

- ADR-0007 的「业务 bounded context 在 `features/`」仍有效；本 ADR 只放开 `packages/` 可承载横向产品 widgets，不允许把 bounded context 搬回 `packages/`。
- `@sigla/widgets` 不是第二个 `apps/web/modules`：禁止放 context-owned 状态机、领域计算、HL ACL、跨 context store。
- TradingView 迁移的理想落点是：通用 widget shell / datafeed adapter 进 `@sigla/widgets`，Perps 组装层进 `features/perps/ui`，`apps/web/trade` 只放页面 slot。
