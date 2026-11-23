---
status: accepted
date: 2026-07-26
supersedes: []
amends:
  - 0026-unified-trade-surface-panel-assembly-at-app-layer
superseded_by: []
amended_by: []
codified_in: []
---

# TradingView widget 生命周期：常驻单实例 + in-place 输入变更

## Status

accepted（2026-07-26，`.scratch/chart-inplace-symbol-switch/` 票 01 + 票 02 + 票 03 落地）。**coin / theme / candleColors / priceDecimals 四轴均已就地化，重建轴只剩 `lang`**；票 03 把实例做成**跨 perp / spot / outcome 常驻**（D7），同时**修订 [ADR-0026](./0026-unified-trade-surface-panel-assembly-at-app-layer.md)** 的 surface 装配形态。

**推翻本仓既有契约**：`packages/widgets/src/tradingview/hooks/useTradingViewWidget.ts` 头部注释自我声明的「MVP 不做 in-place setSymbol / changeTheme / setLocale —— 任一关键 input 变了都整体重建，简化状态机；TV 实例创建本身成本可接受（< 200ms）」。**「成本可接受」这句是本决策要推翻的核心**——成本不在毫秒数，在**用户上下文全丢 + 肉眼可见的白屏闪**。

**继续成立、本 ADR 不动**：[ADR-0014](./0014-horizontal-product-widgets-package.md)（widgets 不放领域——本 ADR 的「符号元信息走壳注入 resolver」正是为守它）、[ADR-0001](./0001-tradingview-vendor-as-workspace-package.md)（vendor 作 workspace 包，本地 typings 即判官）、[ADR-0049](./0049-pure-headless-kernel-jsx-in-shells.md)（JSX 回壳）。

判官 = 本地 vendor typings `packages/charting-library/vendor/v27/charting_library.d.ts` + **HL 官方 `app.hyperliquid-testnet.xyz` 浏览器实测**（下「HL 实测证据」）。

## 背景

### 症状与真根因

切交易对时 K 线图整块闪动。**根因不是渲染性能，是生命周期设计**：`PerpsKlineWidget.tsx` 给整棵图表子树打 `key={coin|theme|lang|priceDecimals}`，任一输入变即 remount ⇒ `w.remove()` → `new widget()` → onReady → resolveSymbol → getBars，期间 `ready=false` 显示 `loadingFallback`。

连带两个既有缺陷同一病根：

1. **没切币也会闪**：`priceDecimals` 由 `market.priceScaleDecimals(markPrice)` 算，输入是**实时** mark 价（5 sig figs + 小数位上限取严）⇒ 价格跨量级时用户什么都没做、图表自己整体重建。
2. **每次切币丢用户上下文**：当前周期、画线、指标、缩放位置全部重置。

### 当初做不了 in-place 的物理原因

`createDatafeed` 是**单币闭包**：`resolveSymbol` 忽略传入的 `symbolName`、直接返回构造期绑定的 coin，`getBars` / `subscribeBars` 也读闭包 `coin`。一个 datafeed 实例只能服务一个符号 ⇒ `setSymbol` 无从谈起。**先有单币 datafeed，才有「切币=重建」的契约**，不是反过来。

### HL 实测证据（agent-browser，2026-07-26）

方法：给 HL 的 TV iframe 打 `data-sigla-mark` 标记 + 在图表父节点挂 `MutationObserver`，切币后核对节点身份与子树增删。

| 观测项 | 结果 |
|---|---|
| 图表技术栈 | TradingView charting library，单 iframe `#tradingview_a4272` |
| perp→perp（AAVE→BTC） | 同一 DOM 节点、标记存活、父子树 **0 次 mutation**、legend 变 `BTCUSD`、**5m 周期保留** |
| **perp→spot（BTC→HYPE/USDC）** | **同样 0 mutation、同一节点、周期保留**，legend 变 `HYPE/USDC-@1035` |
| 切币期间 loading 遮罩 | 无（0 mutation ⇒ React 侧没插任何 overlay），只有 TV 自身内部过渡 |
| spot symbol 编码 | `HYPE/USDC-@1035` = 展示名 + hlCoin 索引拼进同一个 ticker |

⇒ **HL 全程只有一个 TV widget 实例，跨 perp/spot 都不重建**，其 datafeed 是跨 kind 多符号的。这条实测**证伪了立项时「跨 kind 保活意义不大」的直觉**。

### 硬约束：iframe 一旦 reparent 就重载

TV widget 跑在 iframe 里。**不能用 portal 搬运图表容器**——唯一可行手段是让图表容器的 **React 树位置恒定**。这条约束直接否掉了「把 chart 元素当 prop 传进各 Surface」的形态（三个 Surface 是不同组件类型占同一树位置，React 照样卸载整棵子树），并决定了票 03 壳层 hoist 的形态。

## 决策

### D1 — widget 实例常驻，输入变更就地施加

图表 widget 在挂载后常驻，输入变化一律**就地施加**而非重建：

| 输入轴 | 就地手段（vendor typings 行号） |
|---|---|
| coin | `activeChart().setSymbol(ticker)`（`charting_library.d.ts:9422`） |
| theme | `widget.changeTheme(theme)`（`:10696`）**+ 其 promise resolve 后**重放 `applyOverrides(buildOverrides(theme, candleColors))` |
| candleColors | `applyOverrides(buildOverrides(theme, candleColors))`（`:10577`） |
| priceDecimals | `applyOverrides({ 'mainSeriesProperties.minTick': '<10^N>,1,false' })`（`:2809` 官方示例） |

**`changeTheme` 之后必须重放我们施加过的 override 全集**：它把 override 冲回主题默认值，不重放则用户的涨跌配色档（含红绿反转）在切主题时被悄悄打回默认色。两件事必须串行——重放挂在 `changeTheme()` 的 `.then()` 里，不能与之并发；`.then()` 里还要认 cancel 标志，否则连点主题 / 期间因切语言重建了 widget 时，迟到的那次重放会把旧值糊到新 widget 上。

**「全集」包含 `minTick`，不只是蜡烛色**——漏掉它的症状是「切个主题价格轴小数位自己退回构造期的值」，且因为 applied 记录仍说已施加，之后再也不会被纠正。这是本决策最容易只做一半的地方。

**`changeTheme` 传 `{ disableUndo: true }`**（`ChangeThemeOptions`，`:2330`）：主题的真相源是 app，不该进 TV 的 undo 栈——否则图上一次 Ctrl+Z 就让图表主题和 app 脱钩。

⚠️ 「`changeTheme` 会冲掉 override」这条**取自 TV 文档语义、尚未在浏览器现场确认**（本地 dev 的 TV iframe 当前加载不出来，见票 02 备注）。重放是防御性的：若它其实不冲，重放就是一次等值 no-op，代价为零。

**`minTick` override 是 chart 级、跨 `setSymbol` 存活**：一旦用过就必须持续跟当前符号的小数位同步，否则旧值会盖住新符号 `resolveSymbol` 带来的 `pricescale`。实现上小数位的单一事实源仍是壳的 `symbolResolver`（不另开 prop 造第二个来源），hook 在 render 期调 resolver 取当前符号的 `priceDecimals` 作 effect 依赖——**resolver 的契约因此收紧为「纯查表、可在 render 期调用」**。

**唯一保留的重建轴 = `lang`**：TV `locale` 只能构造期给，v27 无 in-place API；切语言极低频，重建可接受——这是**已知取舍**，不是遗漏。

### D2 — datafeed 多符号：一律认 `symbolInfo.ticker`

`resolveSymbol` 按传入的 `symbolName` 解析；`getBars` / `subscribeBars` 取 `symbolInfo.ticker`（TV 未显式给时按文档退回 `name`）。**构造期不再绑定任何 coin / feed**。

这是 D1 的前置物理条件，不是可选优化：datafeed 不去闭包化，`setSymbol` 换了符号也照样取旧币的 K 线。

### D3 — 符号元信息走壳注入 resolver，不走构造期静态参数

`symbolResolver: (ticker) => { symbol, displayName, priceDecimals, feed } | null`，从 ref 读最新。构造期静态 `universe` 参数退役。

**理由是 ADR-0014 而非灵活性**：widgets 包不认识 perp / spot / outcome，也不该认识「哪个 coin 用哪个 CandleFeed」。壳知道，widgets 不知道 ⇒ 元信息只能由壳现场给。resolver 认不出的 ticker 返回 `null`，datafeed 走 `onError` 而**不是静默取错币**。

**ticker 对 widgets 是不透明键**：连「feed 里叫什么」（`symbol`）都由 resolver 给，datafeed 不解析 ticker 语法。反例是「datafeed 自己 decode 出 coin、其余字段问 resolver」——那样一个符号的事实有两个来源，且把 D4 的 ticker 语法钉死进 widgets。

### D4 — ticker 带 namespace 前缀 `<namespace>:<symbol>`

`perp:BTC` / `spot:@107` / `outcome:<coin>`。展示名独立走 resolver。

**理由**：跨 kind 复用同一 datafeed 后（票 03），裸 coin 存在跨来源撞名风险；前缀是唯一性的最小代价。编解码放 `datafeed/chartTicker.ts` 供**壳**用（壳编码、票 03 的壳侧路由解码），**namespace 类型是 `string` 不是 `"perp"|"spot"|"outcome"` 联合**——枚举具体 namespace 就等于把领域塞回 widgets（ADR-0014）。

HL 自己的做法（`HYPE/USDC-@1035` = 展示名 + hlCoin 拼一个串）是同一问题的另一解；我们不照抄，因为把展示名塞进 ticker 会让 ticker 随 legend 文案漂移。

### D5 — 切币后叠加层必须真删，数据就绪后再重放

订阅 `activeChart().onSymbolChanged()`（`:9296`）；触发后 `removeOverlays(registry)`（**真调 vendor adapter 的 `remove()`**，不只是清空登记）。新符号的持仓线 / 挂单线 / TP-SL 必须等 `setSymbol(symbol, callback)` 的 data-loaded callback（`:9422`）后才按当前 props 重放，并 `refreshMarks()`。`onSymbolChanged` 只代表符号已解析，此时 vendor 可能尚无 bar index；提前调 `createPositionLine/createOrderLine` 会抛 `Value is null` 并连累整页 ErrorBoundary。连续切币时必须忽略旧符号的迟到 callback。

**这是 in-place 化最容易漏的坑**：重建路径下这些视觉由 `widget.remove()` 一并清掉，故老的 `resetOverlayRegistry` 只重置登记就够；常驻实例下没有那一下 `remove()`，不显式删就是**上一个币的持仓线残留在新币图上**。

### D6 — loading fallback 只在首次挂载出

`ready` 在就地切币时不回落 ⇒ 旧图一直可见到新数据接上，过渡交给 TV 自身。对齐 HL 实测的 0-overlay 行为。

### D7 — 跨 kind 常驻：一份 TradeLayout + kind 绑定件 + 共享 chart host

图表实例**跨 perp / spot / outcome 存活**，对齐 HL 实测。落地形态由「iframe 不能 reparent」倒推：

- `UnifiedTradeSurface` 稳定渲染**一份** `TradeLayout`（不再按 kind 返回三个不同的 Surface 组件），槽位内容按 kind 取。
- chart 槽 = 稳定的 `TradeChartHost`（哑组件，只读壳局部 `tradeSurfaceStore` 渲染 widget）。
- 另按 kind **条件渲染** `PerpChartBinding` / `SpotChartBinding` / `OutcomeChartBinding`：各跑本 kind 的 hooks，把符号 + 叠加层 + 就绪度发布到 store，自身除 perp 的快捷下单浮层 / TP-SL 弹窗（portal 到 host 发布的图表根）外不渲染任何东西。**条件渲染组件 ≠ 条件调用 hooks**，合法，且非当前 kind 零多余订阅。

store 里两个字段的生命周期**刻意相反**：符号 `spec` 粘性（绑定件卸载不清，切 kind 的空窗期旧符号继续可见，否则等于自己造一次白屏）；就绪度 `status` 易失且带 kind 标签（残留会让新 kind 的槽位拿旧 kind 的 ready 开门——perp 面板走 `useActiveMarketOrThrow`，市场没解析出来就抛）。

**未就绪的 guard 改成盖遮罩，不能改成取代布局**：原先各 Surface 的 `return <LogoLoading/>` 形态会连 chart 槽一起卸载，切 kind 必闪。

**构造期开关不得随 kind 变**：快捷下单是 perp 专属，而 `enabled_features` 与工具栏按钮只能构造期给——它们一旦进构造 effect 的 deps，perp→spot 就是整体重建。故 `chart_crosshair_menu` 与 quick-order bridge 恒装（Plus Button 可见性走运行时 `setPlusEnabled`），**设置齿轮改由独立 effect 按当前 kind 装 / 卸**（disposer 连按钮 DOM 一起摘，否则留一个点不动的空齿轮）。该 effect 认的是「widget 实例世代号」而非 `ready`：切语言重建时 `ready` 不回落（D6 的代价），只有世代号能说明按钮跟着旧实例没了。

**2026-08-27 Addendum（SIGLA-393）**：上述 mobile 例外已被实测翻案。响应式 web 改为一份
`ResponsiveTradeLayout`，chart slot 在 kind 与 layout mode 两个轴上都保持同一路径；perps
`<=1000px` 使用 compact 重排，`1001px+` 使用 desktop，spot / outcome 不扩大原 mobile 范围。
过渡态只能让具体 slot 渲染可空 chrome，不能整页 `return null`。详见 ADR-0021 Addendum。

## 后果

**得到**：切币 / 切主题 / 切配色档 / 价格跨量级全部保留用户当前周期 / 画线 / 指标 / 缩放（专业图表通行语义，带指标模板扫币），且期间无白屏；**「用户什么都没做、mark 价跨量级图表自己闪一下」这个既有 bug 随之消失**。

**代价 / 已知缺口**：

- **`loading_screen` 配色只在构造期给**：切主题后遮罩色仍是旧主题的。实际不可见——D6 之后遮罩只在首次挂载出现，而首次挂载必然用当前主题构造。
- **交易页装配收敛成一个文件**：`UnifiedTradeSurface` 同时握着三个 kind 的槽位内容，跨面 import 变多（`package-by-feature/no-sibling-face-import` 存量 +6，随本次结构变更进 eslint-baseline）。这是「一份 TradeLayout」的直接代价——要减，得把共享面板按规则上提到 `trade/`，那是独立重构。
- **desktop↔compact 不再重建**：resize hooks 在统一树中保持 hook 顺序；compact 只隐藏 handle
  与 desktop-only slot，唯一 `TradeChartHost` 不 reparent。
- **构造期取值的正确性依赖 effect 顺序**：`lang` 变触发重建时，构造 effect 必须读到**同一 commit 里最新的** ticker / resolver / theme / candleColors（这四个已不在其 deps 里）。实现上靠「同步这些 ref 的 layout effect 声明在构造 effect 之前」——同一 commit 内 layout effect 按声明序执行。挪动这两个 effect 的相对顺序会静默破坏它。
- **mobile 也是 datafeed 的消费者**（立项时漏算的第四个调用方）：`apps/mobile/webview-src/datafeed.ts` 用 `import-x/no-relative-packages` 豁免**构建期复用**同一个 `createDatafeed`（Option X，esbuild 独立打 IIFE）。它已跟着改成 resolver 形态，但**仍是单符号宿主**——WebView 切币照旧整体重建，resolver 无视传入 ticker 恒返回那一个符号。「widgets 是 web 专属」在**包依赖**意义上成立，在**源码复用**意义上不成立；改 `createDatafeed` 签名必须连它一起改。
  - **2026-08-31 订正**：这笔深 import 债已由 [ADR-0112](./0112-cross-platform-tradingview-candle-datafeed-module.md) 收口为正式 `@sigla/charting-library/datafeed` 子门；Mobile 单符号宿主语义不变。
