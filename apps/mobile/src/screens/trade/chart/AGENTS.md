# screens/trade/chart — 新文件落哪

> 本文件是 `package-by-feature/no-sibling-face-import` 与 `pnpm arch:dir-shape` 两条报错信息指向的落点判据。
> 上位规则见 [`apps/mobile/AGENTS.md`](../../../../AGENTS.md) 与 ADR-0053。

## 面（区块的直接子目录）

| 面 | 装什么 | 典型件 |
| --- | --- | --- |
| `kline/` | **K 线**：`react-native-webview` + vendored TradingView 的整条宿主链（ADR-0120 第二轴），自带 `chart-type/` `drawing-bridge/` `interval-tabs/` `ohlc-readout/` `preferences/` `runtime-bridge/` `study-bridge/` 七个子面 | `KlineChart` · `KlineChartHost` · `chartHost` · `nativeCandleBridge` · `IndicatorsSheet` |
| `funding/` | **资金费面板**：tab 壳 + 历史区 + 手搓 svg 轻图 + crosshair scrub 全链（ADR-0120 第一轴） | `ChartFundingTab`（tab 壳）· `ChartFundingHistory`（range 选择 + 骨架）· `FundingRateChart`（svg 本体）· `FundingScrubLayer`（只剩色随符号的读数，共享视觉件与手势 hook 在 `src/ui/primitives/chart-scrub-layer/ChartScrubLayer` + `useChartScrubGesture`，SIGLA-682）· `fundingChartGeometry` / `fundingScrubReadings` / `fundingSignDots`（纯函数几何，各带 vitest） |
| `order-book/` | **永续盘口 tab**：数据装配容器 + 分档入口（展示件 `ChartOrderBookView` 是跨面共享件，住区块根） | `ChartOrderBookTab` · `ChartOrderBookGroupingTrigger` |
| `recent-trades/` | **永续最新成交 tab**：数据装配容器 + dev-client 故障注入夹具（展示件 `ChartRecentTradesView` 住区块根） | `ChartRecentTradesTab` · `RecentTradesFailureFixture` |
| `spot/` | **现货侧三件容器**：与 perps 侧对偶，复用区块根的同一批展示件 | `SpotChartHeader` · `SpotChartOrderBookTab` · `SpotChartRecentTradesTab` |

## 判据：新文件落哪

按**它服务于哪个面**落，不按它是什么类型（禁 `components/` `hooks/` `utils/` `shared/` 这类桶，`no-type-bucket-dir` 会报错）。

1. **只服务一个面** → 落那个面。躺区块根 = 抽屉回潮，`arch:dir-shape` 报红。
2. **被 ≥2 个面消费** → 必须落**区块根**。搬进任何一个面，其它面引它当场 `no-sibling-face-import` error——共享件只能上提到最近共同祖先，不能横切。
3. **屏骨架**（`ChartScreen` · `PerpsChartSurface` · `SpotChartSurface` · `ChartHeader` · `ChartActionBar` · `ChartBottomTabs` · `ChartBottomTabsShell`）→ 区块根。它们装配各个面，root → face 的 import 是合法的（规则只拦兄弟 ↔ 兄弟）。

⚠️ **`ChartBottomTabs` 不许自己开一个 `bottom-tabs/` 面**：它同时 import `funding/` `order-book/` `recent-trades/` 三个面，一进子目录就是三条兄弟互引。tab 装配点按第 3 条留根。

⚠️ **子面之间同样是兄弟**：`kline/drawing-bridge/` 不得引 `kline/runtime-bridge/`。两者都要用的东西上提到 `kline/`。

## 区块根现在住着什么

只有两类：**屏骨架**（上面第 3 条）与**真跨面共享件**。后者不是债——`no-sibling-face-import` 明令它们只能待在这里：

- `ChartOrderBookView`（`order-book/` + `spot/` 共用的盘口展示件）
- `ChartRecentTradesView`（`recent-trades/` + `spot/` 共用的成交展示件）
- `ChartMarketHeader`（区块根的 `ChartHeader` + `spot/` 共用）
- `chartMarket`（perps / spot 两套市场视图投影，几乎每个面都消费）

想往根上加文件前先问：**它真被 ≥2 个面消费吗？** 不是 → 它有面可去。

## 一层文件数

`arch:dir-shape` 的单层上限是 20，**闸只算非测试源文件**。区块根那一层还会减掉一部分共享件，但**豁免口径比「上面列的四件」窄**：`scripts/arch-dir-shape.mjs` 的顺序是先 `if (consumers.has("«root»")) continue`、再判扇入面数 ≥2，所以**只要有一个根级文件引它就走不到豁免那一步**。当前实际豁免的只有 `ChartOrderBookView` 与 `ChartRecentTradesView`（两者的消费者全在面里）；`ChartMarketHeader`（被根上的 `ChartHeader` 引）与 `chartMarket`（被五个根级文件引）**照常计数**。⇒ 根层 11 个源文件里计 9 个。

⚠️ 别把这条豁免当额度用：SIGLA-687 之前顶红的那次，`ChartOrderBookView` / `ChartRecentTradesView` 的消费者里也有根级文件，豁免集是**空的**，23 个一个没减。三个面就是那次收口切出来的（SIGLA-635/636 各加几个、每次都局部合理）。

## 图形栈（ADR-0120）

- **图表**（ADR-0120（承 0040-mobile-charting-primitive-hand-rolled-react-native-svg））：**两轴**：轻图 = **手搓 react-native-svg**（`src/ui/primitives/sparkline/Sparkline` / `AreaCurve` / `screens/trade/chart/funding/FundingRateChart` / `screens/prediction/detail/ProbabilityChart` / `screens/prediction/ProbGauge`，纯函数 math + vitest），不引图表库；K 线 = **`react-native-webview` + vendored TradingView**（`src/screens/trade/chart/kline/`）。**图形栈上限两套，引第三套渲染器须先写新 ADR**
