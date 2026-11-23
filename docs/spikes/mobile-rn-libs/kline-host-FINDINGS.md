# FINDINGS — mobile K 线宿主：原生方案能否覆盖 TradingView 能力面

> 票：**SIGLA-616**（父票 SIGLA-606 wayfinder map）。**本文只摆事实，不做裁决**——裁决归 SIGLA-617。
> 日期：2026-09-11。判官序：Expo 官方 docs > React Native 官方 docs > 库官方 docs > npm/GitHub 指标 > 社区文章；
> TradingView 相关引 TradingView 官方；性能数字**不引第三方 benchmark**，本仓实测归 **SIGLA-609**。
>
> **范围**：`apps/mobile` 的 **K 线宿主**（`src/screens/chart/kline/`）。轻图底座（sparkline / 面积曲线 / funding 折线 / 概率折线）归 **SIGLA-615**，见同目录 [`light-charts-FINDINGS.md`](./light-charts-FINDINGS.md)。
> ⚠️ 术语别混：那份文件的「轻图」指本仓的 sparkline 一族；本文 §2.5 的 **Lightweight Charts** 是 TradingView 的另一款产品名。
>
> **没做的事**：未装任何依赖、未改 `apps/mobile` 任何代码、未跑本仓性能实测。

---

## 0. 结论摘要

**摸出来的事实，不是裁决**（裁决归 SIGLA-617）：

1. **能力面断档是数量级的，不是程度问题**。现有宿主实际用到的 TradingView 能力里，**indicator 目录是运行时 `getStudiesList()` 全量开放的 110 个内建指标**（含完整搜索 + 逐项 toggle 的 UI），**drawing 是 104 个 LineTool 的存量**（当前 UI 只开 1 个 `trend_line`，但带完整序列化 + 按 network×perp/spot×coin 分桶持久化）。`@shopify/react-native-skia`（零图表能力，纯 2D 绘图原语）、`react-native-wagmi-charts`（零 indicator、零 drawing、**连 pinch-zoom/pan 都没有**）、`victory-native XL`（零 indicator、零 drawing）三者**在 indicator 与 drawing 上都是完全的零**。

2. **RN 原生生态里，六判据与能力面互斥**。唯一自带指标的 RN 原生候选 `@stacklatte/chart-core`（6 个指标）**周下载 8、单一 maintainer、首版 4 个月**，判据④⑤ 不过；能力最全的开源方案 `klinecharts`（30 指标 + overlay 画线）**是 canvas/browser 库，落地 RN 仍必须 WebView**。→ **没有任何候选两头都满足。**

3. **TradingView 官方明说不提供 native SDK，WebView 就是它唯一支持的移动路径**，且 "fully supported and guaranteed to work on **both iOS and Android**"。我们现在的架构**不是绕道，是官方推荐路径**。

4. **授权不构成换原生的推力**。Advanced Charts 对我们的用法（公司 + 公开产品 + 移动 App WebView + 自备 HL 数据 + 保留 TV logo）是**免费且官方支持**的；本仓已按授权要求保留 logo。🔴 但**授权凭据缺失**：`vendor/v27/` 无 LICENSE/NOTICE，仓库里只有一条 2026-07-06 的口头确认记录 —— 这条需要补证据归档（与技术选型正交）。

5. **WebView 的真实代价里，性能反而可能是优势项**。Apple 官方确认 WKWebView 内 **JIT 正常可用**（只有 Lockdown Mode 关闭），JSC 是四层 JIT；而 RN 侧的 **Hermes 是 AOT 字节码 + 纯解释器**（官方 Design 文档："deserialize the bytecode… and **interpret** it"）。→ **把 110 个指标的数学搬回 RN 侧不一定更快，可能更慢**。这是 SIGLA-609 必测的一条。

6. 🔴 **真正的风险不在性能，在 Android**：① Android 7–9 上 **WebView 版本 = 用户设备上 Chrome 的版本**（可被用户回滚到出厂版），而 **Expo SDK 54 的下限正好是 Android 7**；② **无 GMS 的国行 ROM 不在 Google 的 WebView 更新保证内**，OEM 自建分发、官方零兜底；③ Google **没有全局「最低 WebView 版本」政策**，只有逐 feature milestone，官方正解是 feature detection；④ **本仓 Android 侧 K 线零实测证据**（kline 全目录无 Android 分支、spike 全程 iOS 模拟器、`apps/mobile/FINDINGS.md` 自陈无 Android SDK）。

7. **所有性能数字待 SIGLA-609 实测**。Android / Apple / react-native-webview / RN 官方**一个数字都没给**（Android 官方只定性说启动 "heavy"）。且本仓的性能 harness（`tooling/mobile-performance/`）**当前完全不覆盖 K 线屏** —— SIGLA-609 要先扩 journey 才能拿数。

8. 📌 **顺带发现**：「mobile K 线 = WebView + TradingView」**没有 ADR**，只活在 `.scratch/mobile-chart-kline/PRD.md §2`；而 `apps/mobile/AGENTS.md:48` 的分叉表写的仍是「图表 → 手搓 react-native-svg，不引图表库」（ADR-0040），**与实际形态不一致**。无论 SIGLA-617 裁成哪边，都该补一条 ADR 并修正 AGENTS.md 那一行。

---

## 1. 现有 TradingView 宿主能力面清单（带 file:line）

### 1.0 宿主规模与挂载点

| 项 | 事实 | 出处 |
|---|---|---|
| 宿主代码量 | **46 个非测试文件 / 3832 行** + **21 个测试文件 / 3836 行** | `apps/mobile/src/screens/chart/kline/`（`wc -l`，2026-09-11） |
| WebView 侧 datafeed 入口 | 110 行（esbuild 打成独立 IIFE，**不进 metro bundle**） | `apps/mobile/webview-src/datafeed.ts:1-110` |
| 跨壳 datafeed adapter | 512 行（web / mobile 同源） | `packages/charting-library/src/datafeed/` |
| web 壳同款 TV 封装 | 19 个非测试文件 / 2163 行（另含订单线 / 快捷下单 / overlay，mobile 未用） | `packages/widgets/src/tradingview/` |
| vendor 体积 | v27.004，**21MB 原始 / 582 个 `bundles/*`**，打成 **4.0MB zip** 进 app assets | `packages/charting-library/vendor/v27/`；`apps/mobile/assets/chart/chart-library.zip`（4,015,005 B） |
| 挂载点 | **只在行情详情屏**（Chart screen），Trade tab 不挂 K 线 | `apps/mobile/src/screens/chart/PerpsChartSurface.tsx:23,60`、`SpotChartSurface.tsx` |

### 1.1 图表引擎装配

| 能力 | 实现 | file:line |
|---|---|---|
| widget 构造（vanilla `new TradingView.widget`，standalone 全局构建） | host HTML 字符串拼装，`library_path:"./"` | `kline/chartHost.ts:137-144` |
| 裁掉的 TV 自带 chrome | `disabled_features` 12 项（`header_widget` / `left_toolbar` / `legend_widget` / `timeframes_toolbar` / `control_bar` / `context_menus` / `main_series_scale_menu` / `create_volume_indicator_by_default(_once)` …） | `kline/chartHost.ts:143` |
| 开启的 TV feature | `saveload_separate_drawings_storage`（绘图独立持久化通道） | `kline/chartHost.ts:142` |
| 资产管线 | zip 打包 → 首启 `fflate` 解压进沙箱 → `file://` 加载；按 `ASSET_VERSION` 幂等 | `kline/chartLibrary.ts:9-16,21-57`；`apps/mobile/scripts/pack-chart-library.mjs:29-49` |
| WebView 必需 4 prop（`file://` 子资源） | `allowFileAccess` / `allowFileAccessFromFileURLs` / `allowUniversalAccessFromFileURLs` / `allowingReadAccessToURL` | `kline/KlineChartHost.tsx:80-83` |
| host document 逐 generation 重建（切币 / 切 locale） | 每次写一份 `host-<locale>-<n>.html`，旧的删除 | `kline/useKlineChartHost.ts:92-148` |

### 1.2 Indicator（study）目录 —— **最重的一块**

| 能力 | 事实 | file:line |
|---|---|---|
| 目录来源 | **运行时** `w.getStudiesList()` 全量回传给 RN，不是硬编码白名单 | `kline/chartHost.ts:153` → `chartHostProtocol.ts:16-20`（`StudyCatalogMessage`） |
| vendored v27 内建 study 数 | **110 个**（从 `vendor/v27/bundles/*.js` 抽 `name:"X", metainfo:{`，去重排序） | 见 §6「关键事实」F1，含完整名单 |
| 全量目录 UI | 搜索框 + `All`/`Added` 过滤 + 逐项 checkbox toggle，列表数据 = `state.catalog` | `kline/IndicatorsSheet.tsx:19-29,90-143` |
| 快捷图例（常驻） | 主图 overlay 3 格 `MA / EMA / BOLL` + 副图 4 格 `VOLUME / MACD / STOCH / RSI` | `kline/chartStudyCatalog.ts:4-8,15-20`；`kline/IndicatorToolbar.tsx:57-73` |
| 默认挂载 | `Volume`（独立副图，非 TV 默认 overlay） | `kline/chartStudyCatalog.ts:23`；关掉 TV 自带那条的理由见 `chartHost.ts:7-11` |
| 增删实现 | `chart.createStudy(name, forceOverlay, false)` / `chart.removeEntity(id)`，以 entity id 为唯一激活凭据 | `kline/study-bridge/chartStudyHostScript.ts:27-64` |
| 副图 pane 高度归一 | 单副图钉 20%，多副图吃 45% 总预算均分，地板 40px | `kline/study-bridge/chartStudyHostScript.ts:9-26` |
| 请求/回执协议 | `study-added` / `study-add-failed` / `study-removed` / `study-remove-failed`，requestId 配对 | `kline/chartHostProtocol.ts:22-47`；`kline/study-bridge/chartStudyOperations.ts:13-72` |
| 状态机 | catalog / entities / pending / isReady / isRestoring + 失败回执 feedback | `kline/study-bridge/chartStudyControllerState.ts:8-88`；`kline/chartStudyController.ts:13-36` |
| indicator 名称 i18n | TV 自带（`getStudiesList()` 按 widget `locale` 本地化），12 语种 | `kline/chartHost.ts:139`（`locale`）；`packages/i18n-locales/src/index.ts:147`（`toTradingViewLocale`） |

**指标计算本身全部在 TradingView 内部**——本仓一行 indicator 数学都没写。

### 1.3 Drawing 工具

| 能力 | 事实 | file:line |
|---|---|---|
| **UI 暴露的工具数** | **1 个**：`trend_line`（趋势线）。TV 的 `left_toolbar` 已 disable，其余工具无入口 | `kline/drawing-bridge/chartDrawingHostScript.ts:128`；`kline/chartHostProtocol.ts:74-79`（`tool: "trend_line"` 是**字面量类型**） |
| vendor 内实际带的 line tool | **104 个 `LineTool*` id**（含 Fib 全家 / Elliott / Gann / Pitchfork / Position / RiskReward …），当前**全部无 UI 入口** | 见 §6「关键事实」F2 |
| 工具栏三颗按钮 | 趋势线 / 删除选中 / 清空（清空带 `Alert` 二次确认） | `kline/drawing-bridge/DrawingToolbar.tsx:49-127` |
| 选中态回传 | `selection().onChanged()` + `drawing_event`（create / click） | `kline/drawing-bridge/chartDrawingHostScript.ts:190-215` |
| 序列化 / 反序列化 | `chart.getLineToolsState()` ↔ `chart.applyLineToolsState()`（TV 私有 state 结构，本仓**只当不透明 blob 转运**） | `chartDrawingHostScript.ts:16,175`；结构守卫 `kline/drawing-bridge/chartDrawingState.ts:11-91` |
| 持久化 | AsyncStorage，key 按 **network × perp/spot × coin** 分桶 | `kline/drawing-bridge/mobileChartDrawingStorage.ts:80-87,89-129` |
| 恢复流程 | `chart-ready` → 读盘 → `restore` 指令 → `dataReady()` 后 `applyLineToolsState` → `drawings-restored` 回执 | `kline/drawing-bridge/chartDrawingController.ts:96-138,162-211` |
| 写盘触发面 | `drawing` / `mouse_up` / `undo` / `redo` / `onAutoSaveNeeded` 五个 TV 事件 | `chartDrawingHostScript.ts:205-214` |
| 已知脆弱点（代码注释自陈） | v27 WebView 对**恢复线**的触屏 `allSources` 回调不稳定；`getLineToolsState` 可能返回未完成态，需重试 ≤10 次 × 100ms | `chartDrawingHostScript.ts:72-74,88-104` |

### 1.4 Interval 切换

| 能力 | 事实 | file:line |
|---|---|---|
| 档位全集 | **14 档**（`1/3/5/15/30/60/120/240/480/720/1D/3D/1W/1M`），= HL 支持的全部 candle interval | `packages/charting-library/src/datafeed/tvResolution.ts:13-27`；`kline/intervals.ts:23-26` |
| 常驻 tab | 5 档 `5m 15m 1H 4H 1D`，其余 9 档进 `More` sheet | `kline/intervals.ts:29-35,45-47`；`kline/interval-tabs/IntervalTabs.tsx:33-89` |
| 默认档 | `15`（15m） | `kline/intervals.ts:49` |
| 切换机制 | **in-place，不重载 document**：`injectJavaScript` → `window.__setResolution` → `activeChart().setResolution()` | `kline/chartControls.ts:32-34`；`kline/chartHost.ts:110-113`；`kline/runtime-bridge/useKlineChartRuntimeBridge.ts:28-31` |
| document 未加载完的兜底 | `onLoadEnd` 重放 resolution + chartType（加载前 `injectJavaScript` 是静默 no-op） | `kline/chartControls.ts:40-44`；`kline/KlineChartHost.tsx:87-91` |

### 1.5 Chart type（稿外附加能力）

| 能力 | 事实 | file:line |
|---|---|---|
| 类型数 | **12 种**（bars / candles / hollow / line / lineWithMarkers / stepLine / area / hlcArea / baseline / columns / highLow / **heikinAshi**） | `kline/chartControls.ts:2-15` |
| 切换机制 | 同 interval：`window.__setChartType` → `setChartType(seriesType)` | `kline/chartControls.ts:36-38`；`kline/chartHost.ts:115-118` |

### 1.6 OHLC 读数（crosshair scrub）

| 能力 | 事实 | file:line |
|---|---|---|
| 读数行 | `O H L C` 四格按该 bar 涨跌统一染色 + 右端 `Vol` | `kline/ohlc-readout/ChartOhlcReadout.tsx:20-53` |
| WebView 只回传**时间坐标** | `crossHairMoved()` 订阅，节流 60ms、首帧立发、尾帧必发；离场 `time:null` | `kline/runtime-bridge/chartReadoutHostScript.ts:13,42-55` |
| 数值取自 RN 侧 candle 原文 | 理由：TV 的 bar 是 `number`，HL candle 的 OHLCV 是**字符串**，绕 TV 一圈丢精度 | `chartReadoutHostScript.ts:5-8`；`kline/runtime-bridge/chartReadoutController.ts:1-13` |
| candle 缓存 | 上限 **5000 根**，两路归并 O(N+M)（TV 一次翻页可塞上千根更旧的 bar，且发生在 `onMessage` 同步路径上） | `kline/runtime-bridge/chartReadoutCandles.ts:17,44-75` |
| 缓存外落点 | 返回 `undefined` → 印 `—`，**不拿别的 bar 冒充** | `chartReadoutCandles.ts:84-92` |
| 时间单位 | TV crosshair `time` = UNIX **秒**（UTC），HL `t` = 毫秒 | `chartReadoutController.ts:33-43`（引 vendor `charting_library.d.ts:4904`） |

### 1.7 偏好持久化

| 能力 | 事实 | file:line |
|---|---|---|
| 持久化项 | `resolution` + `chartType` + `indicatorIds[]`（**全局，非按币**） | `kline/preferences/mobileChartPreferences.ts:16-26` |
| 后端 / key / 版本 | AsyncStorage，`sigla:mobile:chart-preferences:v1`，`version:2`，版本不匹配回落默认 | `mobileChartPreferences.ts:13-14,69-71` |
| 写入时机 | 指标 pending 清空且 `isReady` 时回写 entity 名单 | `kline/KlineChart.tsx:125-129` |
| 串行写队列 + hydrate 门 | `saveQueue` 链式；未 hydrate 前整块不渲染 | `kline/preferences/chartPreferencesController.ts:46-56`；`kline/KlineChart.tsx:210-211` |
| 绘图持久化 | **另一套**，按市场分桶（见 §1.3） | `mobileChartDrawingStorage.ts:80-87` |
| 主题 / 涨跌色 | in-place 换主题（`changeTheme` → `applyOverrides`），**不重建 host、不断 candle feed** | `kline/chartHost.ts:28-53,122-131`；`kline/useKlineChartHost.ts:150-176` |

### 1.8 实时 candle 推送路径（高频桥）

```
HL WS ──► composition root 共享 CandleFeed（RN 侧，不在 WebView 内开第二条连接）
      └─► NativeCandleBridge.deliver()  ──► injectJavaScript(`window.__siglaCandleBridge.receive({...})`)
                                        └─► candleObserver → ChartReadoutController（OHLC 读数，零额外订阅）
WebView ──► ReactNativeWebView.postMessage(JSON) ──► onMessage ──► parseCandleBridgeRequest（边界校验）
```

| 环节 | 事实 | file:line |
|---|---|---|
| 桥协议 | `snapshot` / `subscribe` / `unsubscribe` 三种请求 + `snapshot` / `snapshotError` / `candle` 三种投递，**全 JSON 字符串** | `kline/candleBridgeProtocol.ts:8-51` |
| RN→WebView 投递 | 每根 candle = **一次 `injectJavaScript`（一段 JS 源码字符串 eval）** | `kline/candleBridgeProtocol.ts:118-120`；`kline/nativeCandleBridge.ts:95-100` |
| WebView→RN 请求 | `globalThis.ReactNativeWebView.postMessage(JSON.stringify(...))` | `apps/mobile/webview-src/datafeed.ts:29-31` |
| session 隔离 | 每个 host generation 一个 `bridgeSession`（`coin:locale:n`）+ 运行时随机 `runtime`，跨代消息丢弃 | `kline/useKlineChartHost.ts:95-97`；`kline/chartHost.ts:98-105` |
| 历史分页 | HL `candleSnapshot` 单次 ≤5000 根；超窗按时间切片并发拉再合并去重 | `packages/charting-library/src/datafeed/chunkedHistory.ts:18-50` |
| 订阅数 | 1 市场 × 1 interval = 1 条 HL 订阅；OHLC 读数**旁听**同一条，不开第二条 | `kline/nativeCandleBridge.ts:29-34`；`kline/KlineChart.tsx:122` |


---

## 2. 原生候选逐条覆盖评估

> 版本 / 下载量数据取自 npm registry API 与 GitHub API（2026-09-11 实测）。
> **渲染性能 / 帧率一律标「待 SIGLA-609 实测」**，本节不采信任何第三方 benchmark。

### 2.0 SDK 54 的硬约束（评估所有候选的基准线）

| 事实 | 出处 |
|---|---|
| Expo SDK 54 官方锁版：`@shopify/react-native-skia` → **2.2.12**、`react-native-reanimated` → `~4.1.1`、`react-native-worklets` → **0.5.1**、`react-native-svg` → 15.12.1、`react-native-gesture-handler` → `~2.28.0`、`react-native-webview` → **13.15.0** | <https://raw.githubusercontent.com/expo/expo/sdk-54/packages/expo/bundledNativeModules.json> |
| Reanimated 4 **只支持 New Architecture**；SDK 54 是最后一个含 Legacy 架构的版本 | <https://expo.dev/changelog/sdk-54> |
| Reanimated 4.1.x 官方兼容 worklets **0.5.x / 0.6.x / 0.7.x / 0.8.x** → 想抬 worklets 到 0.7.x 官方允许（但偏离 SDK 54 pin，QA 自担） | <https://docs.swmansion.com/react-native-reanimated/docs/guides/compatibility/> |
| SDK 54 官方支持面：**Android 7+ / iOS 15.1+ / compileSdk 36 / targetSdk 36** | <https://docs.expo.dev/versions/v54.0.0/> |

### 2.1 能力覆盖矩阵（对照 §1 的每一条）

| §1 能力 | 现状（TradingView v27） | `@shopify/react-native-skia` 自建 | `react-native-wagmi-charts` | `victory-native` (XL) | `klinecharts`（须 WebView） | `@stacklatte/chart-core` |
|---|---|---|---|---|---|---|
| 蜡烛渲染 | ✅ | 🔧 自建（有绘图原语，无图表） | ✅ `CandlestickChart` | ✅ 41.26.0+ `Candlestick` | ✅ | ✅ |
| **Indicator 目录（110 个）** | ✅ 运行时 `getStudiesList()` | ❌ **零**（纯 2D 绘图原语） | ❌ **零**（README `indicator`/`bollinger`/`macd`/`stochastic`/`moving average` 命中全 0） | ❌ **零**（文档无 technical indicator 章节） | ⚠️ **30 个内置** + `registerIndicator` 自定义 | ⚠️ **6 个**（SMA/EMA/Bollinger/RSI/MACD/Volume） |
| 指标副图 pane / 高度归一 | ✅ | 🔧 全自建 | ❌ | ❌ | ✅（多 pane） | ⚠️ 待查 |
| 指标名 i18n（12 语种） | ✅ TV 自带 | ❌ 自建 | ❌ | ❌ | ❌ 自建 | ❌ |
| **Drawing 工具** | ✅ 104 个 LineTool（当前只开 1 个） | ❌ **零** | ❌ **零**（唯一沾边 `LineChart.HorizontalLine` 是**静态**水平线，不可拖拽、不持久化） | ❌ **零** | ✅ Overlay 体系 + 官方扩展（Fib / Gann / rect / measure） | ❌ **零** |
| Drawing 序列化 / 持久化 | ✅ `getLineToolsState`↔`applyLineToolsState` | ❌ 全自建 | ❌ | ❌ | ✅ overlay 可序列化 | ❌ |
| 14 档 interval + in-place 切换 | ✅ | 🔧 自建（本质是换数据源，不难） | 🔧 自建 | 🔧 自建 | ✅ | 🔧 自建 |
| 12 种 chart type（含 Heikin-Ashi） | ✅ | 🔧 自建 | ❌ 只有 candlestick / line | ⚠️ Line/Area/Bar/Scatter/Candlestick | ✅ | ⚠️ 待查 |
| OHLC 读数 / crosshair | ✅ `crossHairMoved()` | 🔧 自建 | ✅ `.Crosshair` / `.Tooltip` / `.PriceText` | ✅ | ✅ | ✅ |
| **pinch-zoom / pan 历史翻页** | ✅ | 🔧 自建（手势 + 视口 + 增量取数全自建） | ❌ **无**（README `zoom`/`pan`/`pinch` 命中全 0） | ✅ Pan/Zoom | ✅ | ⚠️ gesture-handler peer，覆盖度待查 |
| 偏好持久化 | ✅（本仓自建，与引擎无关） | ✅ 同样可复用 | ✅ | ✅ | ✅ | ✅ |
| 实时 candle 推送 | ✅（本仓 bridge，与引擎无关） | ✅ 直接喂 RN state，**无桥** | ✅ 无桥 | ✅ 无桥 | ❌ 仍要 WebView 桥 | ✅ 无桥 |

图例：✅ 原生支持 · ⚠️ 部分支持 · 🔧 需自建 · ❌ 完全没有

🔴 **一句话**：`indicator` 与 `drawing` 正是票面预判的断档点，且断得比预期更彻底——**RN 原生生态里没有任何一个成熟候选同时提供 indicator 与 drawing**。

### 2.2 `@shopify/react-native-skia` 自建

| 判据 | 结论 | 出处 |
|---|---|---|
| 版本 / 活跃度 | latest **2.11.2**（2026-09-01），周下载 776,214；`commits?since=2025-09-11` 首页即满 100 条；2026-07 以来发 8 个正式版 | <https://registry.npmjs.org/@shopify/react-native-skia>；<https://api.github.com/repos/Shopify/react-native-skia/releases> |
| New Architecture | 官方 installation 文档**未直接写 "New Architecture"**；硬证据：包 manifest 带 Fabric `codegenConfig`（`name:"rnskia"`），且 latest peer 要求 `reanimated>=4.0.0` + `worklets>=0.7.0`，而 Reanimated 4 只支持 New Arch → **实质 New-Arch-only** | <https://raw.githubusercontent.com/Shopify/react-native-skia/main/packages/skia/package.json>；<https://docs.swmansion.com/react-native-reanimated/docs/guides/compatibility/> |
| Expo config plugin | **不需要 plugin**：预编译二进制走普通 npm 依赖（`react-native-skia-android` / `react-native-skia-apple-*`），CocoaPods / Gradle 自动解析，"No `postinstall` script is required"；Expo 提供 `-e with-skia` 模板。**但有原生二进制 → 需 dev build / prebuild** | <https://raw.githubusercontent.com/Shopify/react-native-skia/main/apps/docs/docs/getting-started/installation.md> |
| 双端对等 | 对等（iOS 14+ / Android API 21+），另支持 tvOS / macOS / Web(CanvasKit) | 同上 |
| ⚠️ **SDK 54 版本落差** | SDK 54 pin **2.2.12**；Skia **2.10.0（2026-07-23）起** peer 才要 `reanimated>=4.0.0`+`worklets>=0.7.0`，2.9.1 及以前只要 `reanimated>=3.19.1` → 想上 2.10+ 必须把 worklets 抬到 0.7.x（Reanimated 官方兼容表允许，但脱离 SDK 54 pin） | registry 逐版本 peer 比对 |
| 可退出 | 耦合面**大但清晰**：它是渲染底座，K 线每个像素都归它画，换掉 = 重写渲染层；但不绑架业务代码 | — |
| **能力覆盖** | 🔴 **零图表能力**。API 面只有 Canvas/Group/Paint/Path/Picture/Image/Video/Text-Paragraph/Shader/Filter/Mask/Skottie。README 自述 "High-performance **2d Graphics** for React Native using Skia" | <https://shopify.github.io/react-native-skia/docs/getting-started/hello-world/>；<https://raw.githubusercontent.com/Shopify/react-native-skia/main/README.md> |

**结论**：Skia 是**底座不是方案**。走这条路 = 自己写 110 个 indicator 的数学 + 多 pane 布局 + 画线工具 + 序列化持久化 + 手势视口 + 增量翻页。渲染性能待实测。

### 2.3 `react-native-wagmi-charts`

| 判据 | 结论 | 出处 |
|---|---|---|
| 版本 / 活跃度 | latest **3.0.1**（2026-09-04），周下载 24,625；repo `coinjar/react-native-wagmi-charts` 714 star，`commits?since=2025-09-11` 共 **30 条**，最近 2026-09-07 | <https://registry.npmjs.org/react-native-wagmi-charts>；<https://api.github.com/repos/coinjar/react-native-wagmi-charts> |
| New Architecture | README **零次**提 New Architecture / Fabric / TurboModule。**纯 JS**（无原生代码、无 codegenConfig），架构兼容性由 peer（svg / gesture-handler / reanimated）决定 → **未找到官方声明，结构上不构成障碍** | README 关键词计数 |
| Expo config plugin | 不需要（纯 JS）。deps：`d3-array` / `d3-scale@^2` / `d3-shape` / `react-native-redash@^18.1.5` | <https://registry.npmjs.org/react-native-wagmi-charts> |
| 双端对等 | 对等（纯 JS + SVG）；Web 自述 experimental | README |
| SDK 54 兼容 | ✅ peer 全部命中 SDK 54 版本。README 明写 Reanimated 4 用法（"If you use Reanimated 4, also install a compatible version of `react-native-worklets`"）→ **与我们的 reanimated 4.1 + worklets 0.5 兼容** | README |
| 可退出 | 耦合面小（组合式组件 + hooks，数据是普通数组）。⚠️ 传递依赖 `react-native-redash@18.1.5`（2026-01-21）属弱维护面 | <https://registry.npmjs.org/react-native-redash> |
| **能力覆盖** | 🔴 公开 API 只有 `CandlestickChart.Provider / .Candles / .Crosshair / .Tooltip / .PriceText / .DatetimeText` + 4 hooks。**indicator 零 · drawing 零 · volume 零 · zoom/pan/pinch 零**（README 关键词命中均为 0；`rsi` 的 7 次命中全是 "ve**rsi**on" 假阳性） | README 全文关键词计数 |

**结论**：定位是「**一屏静态 K 线 + 十字光标 tooltip**」。对照 §1，交易所级 K 线要自建的部分占 80%+；**连 pinch-zoom / pan 历史翻页都没有**——这是 K 线的基本盘，不是加分项。

### 2.4 商业 / 其他候选

| 候选 | 关键事实 | indicator | drawing | 判据速评 |
|---|---|---|---|---|
| **TradingView Advanced Charts**（现状） | 官方原文："**Native wrappers for iOS or Android are not provided.** You can embed… using a WebView"，且 iOS/Android WebView 内 "fully supported and guaranteed to work" | ✅ 110 | ✅ 104 LineTool + 保存/加载 | New Arch 由 `react-native-webview` 承担（SDK 54 内，13.15.0）；纯 JS + 本地 assets；双端官方担保；商业产品持续发版；退出成本 = datafeed 适配层 |
| `victory-native` (XL, 基于 Skia) | latest **42.0.1**（2026-08-31），周下载 254k。**41.26.0（2026-06-09）起才有 candlestick**（`Candlestick` / `useCandlestickPaths` / OHLC geometry） | ❌ 零 | ❌ 零 | ⚠️ **42.x peer 要 skia `>=2.6.0`，高于 SDK 54 的 2.2.12**；**41.26.0 peer 是 `>=1.2.3`，可原样落地 SDK 54**。比 wagmi 多 Pan/Zoom + headless |
| `klinecharts` | latest **10.0.3**（2026-08-27），周下载 27,575。自述 "Lightweight k-line chart built with **html5 canvas**"，**无官方 RN 原生版** | ✅ **30 个内置**（MA/EMA/SMA/BBI/BOLL/SAR/MACD/RSI/**KDJ**/TRIX/ROC/MTM/AO/CCI/WR/BRAR/DMI/CR/VOL/OBV/PVT/EMV/AVP/VR/DMA/PSY/BIAS…）+ `registerIndicator` | ✅ Overlay + 官方扩展 `@klinecharts/extension`（Fib spiral / Gann box / rect / measure），扩展 requirement 明写「A **browser environment**」 | 🔴 **落地 RN 仍必须 WebView**。社区包 `klinecharts-react-native@0.1.7`（2025-09-23，peer `react-native-webview`）**周下载 4、单人维护** → 不可作主依赖。它是 PRD 当年的「授权闸不通时的备胎」 |
| `react-native-charts-wrapper` | latest 0.7.0（npm **2026-05-05**），上一版 0.6.0 是 **2023-10-28**（停摆 ~2.5 年）；周下载 5,487。master `package.json` **无 `codegenConfig`** = 仍是 legacy ViewManager，靠 interop 层。New Arch PR #1018 合并于 **2026-05-31**，晚于 0.7.0 发布 → 大概率不在已发布版本里。README `new architecture`/`fabric`/`turbomodule` 命中 **0** | ❌ | ❌ | 🔴 **不推荐**：New Arch 只靠 interop（RN 0.82 起 legacy API 删除已排期）、需 prebuild、双端两套原生图表库天然不对等、维护弱、不在 SDK 54 矩阵内 |
| `@stacklatte/chart-core` | 2.3.3（2026-08-15），MIT，**周下载 8**，首版 2026-05-08，单一 maintainer；peer `skia>=2.0.0`（可配 SDK 54 的 2.2.12）+ `react>=19` + `react-native>=0.79` | ✅ **6 个**（SMA/EMA/Bollinger/RSI/MACD/Volume，README 称 RSI 走 Wilder 平滑、MACD 12/26/9、200+ 单测） | ❌ 零 | 🔴 **唯一自带指标的 RN 原生候选，但 bus factor 极高**（周下载 8 / 单人 / 首版 4 个月）。按判据 4/5 不该作主依赖，**可作自建的实现参考** |
| `react-native-livechart` | 4.21.0（2026-08-26），周下载 4,771。README 明确声明 New Arch（"currently targets React Native's New Architecture… no native module or Codegen surface"） | ❌ | ❌（有 reference lines & bands / markers / order ticket，非用户画线、无持久化） | ⚠️ peer 要 `skia>=2.6.0` + `reanimated>=4.0.0` + `worklets>=0.7.0` → **与 SDK 54 pin 冲突**，要抬版本 |
| `@wuba/react-native-echarts` | 3.1.1（2026-07-06），周下载 44,352 | 需自算 | ❌ | ECharts candlestick 系列可用；指标要自己喂数据 |
| 其余（`react-native-stonk-charts` 571/w · `react-native-vroom-chart` 47/w · `react-native-financial-charts` 12/w · `rn-cute-charts` 14/w） | 均有 candlestick，**indicator / drawing 全零** | ❌ | ❌ | 下载量与维护面不满足判据 4/5 |

### 2.5 授权最干净的同厂替代：Lightweight Charts

- **Apache 2.0**，且**有官方 iOS / Android 原生 wrapper**（<https://github.com/tradingview/LightweightChartsIOS>、<https://github.com/tradingview/lightweight-charts-android>），授权与 web 版相同。
- 🔴 **但能力面差着量级**：内置只有 **6 种 series**（Area / Bar / Baseline / Candlestick / Histogram / Line），**无 indicator、无 drawing tool**（<https://tradingview.github.io/lightweight-charts/docs>）。
- 社区补丁 `lightweight-charts-indicators@0.5.0`（2026-07-17，MIT，周下载 2,258）号称 446 指标 + PineScript v6 兼容 + drawing primitives（<https://registry.npmjs.org/lightweight-charts-indicators>）—— **周下载 2.3k 的社区单包，按判据 4/5 不满足准入**。
- 注意：Lightweight Charts 的 attribution 要求**显式点名 mobile application**：「you shall add the 'attribution notice' from the NOTICE file and a link to https://www.tradingview.com/ to the page of your website or **mobile application** that is available to your users」（<https://github.com/tradingview/lightweight-charts/blob/master/README.md>）。

### 2.6 若真要自建，工作量的下界（事实，不是估算）

自建路线必须从零补齐的、**当前完全由 TradingView 提供**的东西：

1. **110 个 indicator 的数学**（§1.2；名单见 §6 F1）——外加参数面板、多 pane 布局与高度归一、图例、i18n。
2. **drawing 工具的交互 + 序列化 + 持久化**（§1.3）——当前 UI 只开 1 个 `trend_line`，**这一条是自建路线里最轻的**；但「触屏上画线 / 选中 / 拖端点 / 跨周期坐标锚定」的交互本身不平凡，且本仓在 TV 上都还踩到两处不稳（`chartDrawingHostScript.ts:72-74,88-104`）。
3. **手势视口 + 增量历史翻页**（pinch / pan / 惯性 / 边界取数 / 与父 `ScrollView` 的手势仲裁）。
4. **12 种 chart type**（含 Heikin-Ashi 这类要重算 OHLC 的）。
5. **跨壳一致性代价**：web 壳仍跑 TradingView（`packages/widgets/src/tradingview/`，19 文件 2163 行，且另有订单线 / 快捷下单 / overlay）。mobile 换原生 = **同一产品两套 K 线实现长期并存**，视觉与行为要人工对齐。

---

## 3. WebView 现方案的实际代价

> 🔴 **官方一个性能数字都没给**（Android / Apple / react-native-webview / RN 官方全部只有定性描述）。
> 本节严格区分「官方说法」与「**待 SIGLA-609 实测**」。

### 3.1 启动耗时

| 项 | 事实 | 出处 |
|---|---|---|
| Android 官方定性 | "When your app first uses a WebView, the system performs specific startup tasks. **This startup process is heavy.**" 隐式启动发生在 UI 线程，"blocks your app from processing user input and **drastically increases the risk of ANR errors**"，并会拖累 "app startup time and time-to-first-display" | <https://developer.android.com/develop/ui/views/layout/webapps/optimize-webview-startup> |
| Android 官方缓解手段 | `WebViewCompat.startUpWebView()`："shifts a significant amount of the startup workload to a background thread"；需 **Jetpack Webkit ≥ 1.16.0**；配套诊断 `getUiThreadBlockingStartUpLocations()` | 同上 |
| 🔴 本仓现状 | **没有做任何 WebView 预热**；`react-native-webview` 不会代劳，要自己写一小段原生 / Expo module | `apps/mobile/src/screens/chart/kline/` 全目录零 `Platform` 分支、零 Android 代码 |
| 本仓额外的**首启一次性成本** | 4.0MB zip → `fflate` **纯 JS 解压 582 个文件**写进沙箱（Hermes 上跑），之后按 `.ready` 标记幂等跳过 | `kline/chartLibrary.ts:26-57`；`chartLibrary.ts:41`（"纯 JS，Hermes 可跑"） |
| 本仓每次挂载成本 | 每次挂载重写 `datafeed.js`（29.7KB）+ 按 generation 生成并写一份 host HTML | `kline/chartLibrary.ts:59-65`；`kline/useKlineChartHost.ts:99-127` |
| 数字 | **无官方数字，待 SIGLA-609 实测** | — |
| Apple 侧 | ❌ `WKWebView` 文档**完全不提**初始化成本 | <https://developer.apple.com/documentation/webkit/wkwebview> |

### 3.2 内存

| 项 | 事实 | 出处 |
|---|---|---|
| Android 架构 | "WebView's browser code runs in **the app's process**"；渲染进程独立且 sandbox；GPU / Network service **in-process on all OS versions**（"This saves memory"） | <https://chromium.googlesource.com/chromium/src/+/HEAD/android_webview/docs/architecture.md> |
| iOS 架构 | Apple 官方：「**Web views use a separate process** to render and manage web content. WebKit calls this method when the process for the specified web view terminates **for any reason**.」（`webViewWebContentProcessDidTerminate(_:)`，iOS 9+） | <https://developer.apple.com/documentation/webkit/wknavigationdelegate/webviewwebcontentprocessdidterminate(_:)> |
| 🔴 本仓未处理该回调 | `react-native-webview` 没暴露它、本仓也没接。**内容进程被回收 → 图表整块变白、App 侧无崩溃日志**。代码里已经**承认这个场景存在**并在读数控制器上做了复位兜底，但没有重载逻辑 | `kline/runtime-bridge/chartReadoutController.ts:85-87`（注释："WebView 重新加载 document（**内容进程回收** / 加载重试）时 RN 组件不一定重挂"） |
| 数字 | **Android / Apple 均无官方 MB 数，待 SIGLA-609 实测**（Android renderer 是独立进程，须分进程统计） | — |

### 3.3 桥通信延迟（高频 candle 推送）

| 项 | 事实 | 出处 |
|---|---|---|
| 协议硬限制 | "window.ReactNativeWebView.postMessage **only accepts one argument which must be a string**" → **每条消息强制 `JSON.stringify` / `JSON.parse`，绕不开** | <https://github.com/react-native-webview/react-native-webview/blob/master/docs/Guide.md> |
| 本仓形态 | RN→WebView 每根 candle = **一次 `injectJavaScript`（一段 JS 源码字符串 eval）** | `kline/candleBridgeProtocol.ts:118-120`；`kline/nativeCandleBridge.ts:95-100` |
| 🔴 New Architecture **不改善这一段** | RN 官方说的 "JSI removes the asynchronous bridge… without serialization costs" 覆盖的是 **JS ↔ native**；`ReactNativeWebView.postMessage` 的字符串限制在 **native ↔ WebView 渲染进程** 那一段，由 react-native-webview 自己的协议决定。RN / react-native-webview 文档**没有任何**「新架构降低 WebView 消息延迟」的表述 | <https://reactnative.dev/architecture/landing-page>；react-native-webview docs 无对应表述 |
| HL 推送频率 | 🔴 **HL 官方文档未规定 candle 订阅的推送频率或限流**（`candle` 订阅只给 payload 形状） | <https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions> |
| 历史翻页的**峰值**压力 | HL `candleSnapshot` 单次上限 5000 根（官方："Only the most recent 5000 candles are available"），本仓超窗并发切片拉取；TV 一次左拉可塞进上千根 bar，且落在 WebView `onMessage` 的**同步路径**上 | <https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint>；`packages/charting-library/src/datafeed/chunkedHistory.ts:18-50`；`kline/runtime-bridge/chartReadoutCandles.ts:37-43`（代码注释已认下这条） |
| 已有的减压设计 | crosshair 节流 60ms；candle 缓存两路归并 O(N+M)；OHLC 读数旁听同一条订阅不开第二条 | `kline/runtime-bridge/chartReadoutHostScript.ts:13`；`chartReadoutCandles.ts:44-75`；`kline/nativeCandleBridge.ts:29-34` |
| 数字 | **react-native-webview 与 RN 官方均无 benchmark，待 SIGLA-609 实测**（RTT + JSON 序列化占比，iOS/Android 各跑） | — |

### 3.4 🔴 Android System WebView 版本碎片化（对「双端一等」影响最大）

| 项 | 事实 | 出处 |
|---|---|---|
| 分发模型 | Android 5.0 起 WebView 是**可独立更新的系统组件**，作为 APK / App Bundle 分发；Google 通过 Play Store **与 Chrome 同节奏**（每 6 周）更新 | <https://chromium.googlesource.com/chromium/src/+/HEAD/android_webview/docs/webview-providers.md>；<https://developer.android.com/develop/ui/views/layout/webapps/jetpack-webkit-overview>；<https://chromium.googlesource.com/chromium/src/+/HEAD/android_webview/docs/faq.md> |
| Trichrome 已过时 | Chromium HEAD："We ship WebView separately from Chrome **for stability reasons**"；"You may see references to Trichrome but this should be considered **a historical artefact**." → 2026 的现实是 standalone WebView APK | <https://chromium.googlesource.com/chromium/src/+/HEAD/android_webview/docs/build-instructions.md> |
| 🔴 **Android 7–9 是真实风险区间** | 这三代 GMS 设备的默认 provider 是 **`com.android.chrome`**（Monochrome），且 "the `com.google.android.webview` package will be **disabled by default**" → **WebView 版本 = 用户设备上 Chrome 的版本**，用户卸载 Chrome 更新即回落出厂版本。Android 10+ 才解耦 | <https://chromium.googlesource.com/chromium/src/+/HEAD/android_webview/docs/legacy-os-behavior.md> |
| 🔴 **Expo SDK 54 的 Android 下限正好落在这个区间** | SDK 54 官方支持表：**Android 7+**（= API 24） / iOS 15.1+ / compileSdk 36 / targetSdk 36 | <https://docs.expo.dev/versions/v54.0.0/>；<https://developer.android.com/tools/releases/platforms> |
| 无「最低 WebView 版本」政策 | Google 官方**没有**任何全局最低支持版本；只有逐 feature 的 milestone 标注（androidx.webkit 1.17.0：HTTP Cache API 需 **M151+**，Socket Tagging 需 **M133+**）。官方给的正解是 **feature detection** (`WebViewFeature.isFeatureSupported`)，不是版本判断 | <https://developer.android.com/jetpack/androidx/releases/webkit>；<https://developer.android.com/develop/ui/views/layout/webapps/jetpack-webkit-overview> |
| 官方承认不可控 | "While you control the Jetpack Webkit version in your app, **you can't control the WebView APK updates on users' devices**… your app must still be cautious to not call into APIs that that particular version of the WebView APK doesn't support." | 同上 |
| 🔴 无 GMS / 国行 ROM | GMS 设备被强制："Vendors shipping OS images which include GMS and the Play Store **must use Google's provided WebView configuration**"。**反推：非 GMS 镜像不在这条保证内**——OEM 要自建签名 + 分发通道，官方不提供任何保证或兜底 | <https://chromium.googlesource.com/chromium/src/+/HEAD/android_webview/docs/webview-providers.md>；<https://chromium.googlesource.com/chromium/src/+/HEAD/android_webview/docs/aosp-system-integration.md> |
| 用户禁用 WebView 的后果 | 官方原话："apps which use WebView are likely to **crash or malfunction**" | <https://chromium.googlesource.com/chromium/src/+/HEAD/android_webview/docs/faq.md> |
| WebView ≠ Chrome 的行为差异 | 官方列举："WebView's browser process is the app's process"；不渲染 viewport 外任何 UI；**不实现 Web Permissions API**；"a number of behaviours and APIs that aren't shared with Chrome… can cause **unexpected compatibility issues with Chromium changes**" | <https://chromium.googlesource.com/chromium/src/+/HEAD/android_webview/docs/web-platform-compatibility.md> |
| 已知问题渠道 | WebView bug 走 `issues.chromium.org`（component 1456456）；能在 Chrome 复现的走 `crbug.com/wizard`。**没有独立的「Android WebView release notes」页**，只能跟 Chrome for Android 的 | <https://chromium.googlesource.com/chromium/src/+/HEAD/android_webview/docs/bugreport.md> |
| 🔴 **本仓的 Android 敞口** | ① kline 全目录**零 Android 分支、零 `Platform` 判断**；② spike 实证**全程只在 iOS 模拟器**（`.scratch/mobile-chart-kline/FINDINGS.md:14,61`）；③ `apps/mobile/FINDINGS.md:79-80` 自陈「本机无 Android SDK → Android 运行验证留作 follow-up」；④ TradingView v27 在**任何** Android WebView 版本上的渲染表现，本仓**零证据** | 见左列 file:line |
| TradingView 官方最低 Android | Advanced Charts 移动集成文档写明最低 **Android 5.0 (Lollipop)** | <https://www.tradingview.com/charting-library-docs/latest/mobile_specifics/> |

### 3.5 react-native-webview 13.15 本身

| 项 | 事实 | 出处 |
|---|---|---|
| Expo SDK 54 锁定版本 | **13.15.0**（`bundledNativeModules.json`）；13.15.0 发布于 **2025-06-08** | <https://raw.githubusercontent.com/expo/expo/sdk-54/packages/expo/bundledNativeModules.json>；<https://github.com/react-native-webview/react-native-webview/releases> |
| New Architecture | v13.15.0 README 原文："This project supports both the old (paper) and **the new architecture (fabric)**." → 我们的 `newArchEnabled=true` 走官方支持的 Fabric 路径 | <https://github.com/react-native-webview/react-native-webview/blob/v13.15.0/README.md> |
| Expo 接入方式 | **纯 autolinking，无 config plugin**；Expo 文档标注 "Included in Expo Go" | <https://docs.expo.dev/versions/v54.0.0/sdk/webview/> |
| 维护活动 | 持续发版至 **16.0.0（2026-07-11）**。断点：v14 drop Android API<24；**v16 起不再支持 Paper，要求 New Architecture + RN ≥0.76 + iOS ≥15.1** → 我们升级无架构阻塞，但跨 3 个 major 要逐条读 breaking change | <https://github.com/react-native-webview/react-native-webview/releases> |
| 🔴 维护者官方表态（风险信号） | "limited time"，优先 review/merge PR 而非解决 issue，"issues will mostly serve as a discussion place for the community" → **出坑的官方立场是自己发 PR** | <https://github.com/react-native-webview/react-native-webview> |
| 官方承认的不可靠 API | "`injectedJavaScriptBeforeContentLoaded`… On Android, this may work, but it is **not 100% reliable**." | <https://github.com/react-native-webview/react-native-webview/blob/master/docs/Guide.md> · Reference.md |

### 3.6 iOS 侧的**反向**事实：JIT 是 WebView 的性能优势，不是代价

| 项 | 事实 | 出处 |
|---|---|---|
| WKWebView 内有 JIT | Apple 官方："Certain complex web technologies, like **just-in-time (JIT) JavaScript compilation, are disabled** unless the user excludes a trusted site from **Lockdown Mode**." → 反读 = 非 Lockdown Mode 下 JIT 正常可用 | <https://support.apple.com/en-us/guide/personal-safety/ipsd5baf79d0/web> |
| JSC 四层 JIT | Interpreter → Baseline JIT → DFG JIT → FTL JIT | <https://docs.webkit.org/Getting%20Started/Introduction.html> |
| Hermes 无 JIT | Hermes 官方："ahead-of-time static optimization and compact bytecode"；Design 文档："the VM will deserialize the bytecode from the file and **interpret** it"。RN 官方 Hermes 页只讲启动/内存/包体，**全文不提 JIT** | <https://github.com/facebook/hermes/blob/main/README.md> · `/doc/Design.md`；<https://reactnative.dev/docs/hermes> |
| **推论（非官方直述，待实测）** | 110 个 indicator 的数学现在跑在**有 4 层 JIT 的 JSC** 上；搬到 RN 侧就是搬到**纯解释器 Hermes**。对指标热循环，「搬回原生」**不一定更快，可能更慢** → 🔴 这是 SIGLA-609 必测的一条，直接左右 SIGLA-617 的裁决 | — |

### 3.7 App Store 审核

引 <https://developer.apple.com/app-store/review/guidelines/>：

- **2.5.6**："Apps that browse the web must use the appropriate **WebKit** framework and WebKit JavaScript." → 用 `WKWebView` 是**合规路径**，不是风险。
- **4.2 / 4.2.2**（Minimum Functionality / 反「web clippings」）：针对「整个 App 就是网页壳」的情形。我们是原生 RN 壳 + **一块** WebView 图表（且只在行情详情屏），**不触**。
- **4.7**：管的是「App 内分发第三方 HTML5 mini app / mini game」。我们自家随包分发的图表库不属该场景；但 4.7 的责任条款提示：**图表资源应随包走本地 bundle**（本仓正是如此，`file://` 从沙箱加载，`kline/chartLibrary.ts`），别改成远端 CDN 拉取。

### 3.8 本仓现有的测量能力（给 SIGLA-609 铺路）

- 已有一套完整的 mobile 性能 harness：`tooling/mobile-performance/`（journey 回放 / frame hitch 分析 / workload / 真机验收）。
- 🔴 **但它目前完全不覆盖 K 线屏**：`journey.yaml` 只走 Trade tab（`grep -i "chart\|kline\|webview" tooling/mobile-performance/journey.yaml` 零命中）。SIGLA-609 要**先扩 journey** 才能拿数。

---

## 4. TradingView charting-library 的授权边界

> 全部引 TradingView 官方页。**License Agreement 原文不在公网**——公开文档只以转述形式出现，原文随私有 repo 下发。

### 4.1 产品线与许可模式

| 产品 | License | 价格 / 准入 | 出处 |
|---|---|---|---|
| **Lightweight Charts™** | **Apache 2.0**（open source） | 免费，任何人 | <https://github.com/tradingview/lightweight-charts/blob/master/LICENSE> |
| **Advanced Charts**（= 原 Charting Library，**本仓用的就是它**） | Proprietary | **免费**，条件：保留 TradingView attribution + 部署环境公开；**仅公司可申请** | <https://www.tradingview.com/free-charting-libraries/> |
| **Trading Platform** | Proprietary | 需向 broker 收 licensing fee | <https://www.tradingview.com/trading-platform/> |

官方原话（<https://www.tradingview.com/HTML5-stock-forex-bitcoin-charting-library/>）：

> "At this time, we don't provide the Advanced Charts and the Trading Platform libraries for personal use, hobbies, studies, or testing. These licenses are only available to companies for use in **public web projects and/or applications**."

Advanced Charts vs Trading Platform 的分界是**下单能力**（order ticket / DOM / Broker API），不是图表能力
（<https://www.tradingview.com/charting-library-docs/latest/getting_started/Frequently-Asked-Questions/>："Trading Platform involves licensing fees for brokers, while Advanced Charts is free to use"）。
🔴 本仓 mobile 侧只画图不下单（K 线屏是只读行情屏，CTA 跳 Trade tab），**不触碰 Trading Platform 的付费线**；
但 web 壳的 `packages/widgets/src/tradingview/integration/quickOrderBridge.ts` 是「图上快捷下单」，是否踩线值得单独核。

### 4.2 免费的两个硬条件

<https://www.tradingview.com/charting-library-docs/latest/introduction/>：

> "Advanced Charts is available for free provided that the **TradingView attribution remains visible** and the implementation environment is **public** (not for private use or behind a paywall)."

- **attribution**：Customization 文档（<https://www.tradingview.com/charting-library-docs/latest/customization/>）只给 `move_logo_to_main_pane` 调**位置**，不给移除开关——"The visibility of the TradingView logo depends on the terms of your license agreement. Contact your TradingView account manager."。去 logo 是付费选项（<https://www.tradingview.com/free-charting-libraries/> 把 "Free **with TradingView logo**" 直接写成价格条件）。
- ✅ **本仓已满足**：PRD M4 的 chrome kill-list 明确把 **TV logo 列为「保留（约束，非选项）」**，理由写的正是授权 attribution（`.scratch/mobile-chart-kline/PRD.md:137-138,149`），M4 实测截图核对 "logo 保留"（同文件 :160,164）。
- 通用条款（<https://www.tradingview.com/policies/>）同样写死："The use of any TradingView products outside the TradingView website, without a proper attribution of TradingView, is not allowed."

### 4.3 禁止再分发 —— 🔴 对「vendored 进 git」最相关的一条

<https://www.tradingview.com/charting-library-docs/latest/quick-start/> 原话：

> "The library is **not redistributable**. It is prohibited to use any part of the library in **public repositories**."
>
> "Advanced Charts and Trading Platform should only be downloaded from the official TradingView repositories… Obtaining the library from third-party services is strictly prohibited and may lead to legal consequences."

对本仓的含义：

- **条款字面只禁 public repo**。`berthlab/berth` 实测为私有（未认证访问 GitHub 返回 404），字面上不违反。
- ⚠️ **但本仓无任何 license 凭据**：`packages/charting-library/vendor/v27/` 下**没有 LICENSE / NOTICE 文件**，`git ls-files` 显示 **590 个 vendor 文件被跟踪**；`vendor/v27/package.json` 的 description 只有 `CL v27.004 (internal id 1ca8700b @ 2024-04-17T14:32:06.723Z)`。来源与批准状态**无法从仓库自证**。
- 仓库现存的授权记录只有一条内部口头结论：`.scratch/mobile-chart-kline/FINDINGS.md:63` + `PRD.md:126`「**授权闸已解除（2026-07-06 大佬确认），TradingView 商业授权已覆盖原生 App**」，同处并注明「仓库无 LICENSE 文件」。**这条没有可引证的文件/URL 支撑**，属待补证据。

### 4.4 准入方式

<https://www.tradingview.com/charting-library-docs/latest/quick-start/>：

> "The libraries are hosted in a **private GitHub repository**. To get access: … submit the access request form. … Once approved, you will receive a GitHub invitation."

`github.com/tradingview/charting_library` 未认证访问返回 404（私有）。公开的只有示例仓
`github.com/tradingview/charting-library-examples`（**MIT，只覆盖示例代码，不含也不覆盖 library 本体**）。

### 4.5 移动 App 使用 —— 官方明确支持 WebView，且**不提供原生 SDK**

<https://www.tradingview.com/charting-library-docs/latest/mobile_specifics/>：

> "Native wrappers for iOS or Android are **not provided**."
> "The libraries are **fully supported and guaranteed to work when running inside a WebView environment on both iOS and Android** platforms."

官方同页给出 Android WebView / iOS WKWebView / **React Native** 三份集成示例，最低 Android 5.0 (Lollipop)。
🔴 **我们当前的 RN + WebView 架构正是 TradingView 官方推荐且唯一支持的移动路径**，不是绕道。
FAQ 对「有无 iOS/Android native SDK」的回答是 "No, not currently"。

### 4.6 数据源约束

<https://www.tradingview.com/charting-library-docs/latest/connecting_data/>：库不提供任何行情，必须接自己的数据源。
反向约束在 <https://www.tradingview.com/policies/>：TradingView 自家 content/market data 禁止 sublicense / 再分发。
→ 我们喂 Hyperliquid 自家数据，**不触碰**。

### 4.7 终止条款

公开页只能查到**账号层面**的终止（<https://www.tradingview.com/policies/>，"may, without prior notice, immediately terminate…"）。
**Charting Library license 自身的终止/撤销条款无公开原文**。

### 4.8 授权结论对技术选型的影响

- **授权不构成换原生的推力**：Advanced Charts 对我们的用法（公司 + 公开产品 + 移动 App WebView + 自备数据 + 保留 logo）是**免费且官方支持**的。
- **授权构成两条待办**（与技术选型正交）：① 补齐 license 凭据归档（谁申请、批准记录、agreement 原文）；② 书面确认「私有 monorepo 全量 vendored 590 文件」与「library 文件随 app bundle 分发」两点是否符合 agreement 原文。
- **若哪天要摆脱 TradingView**，同厂的 **Lightweight Charts（Apache 2.0，且有官方 iOS/Android 原生 wrapper）** 是授权最干净的下家——但它是**无 indicator、无 drawing tool** 的轻量图表库，能力面与 §1 差着量级（见 §2）。

---

## 5. 准入六判据逐条过

判据：① New Architecture 官方支持 ② Expo config plugin 可用或纯 JS ③ iOS + Android 双端对等 ④ 近 12 个月有维护活动 ⑤ 可退出 ⑥ 在 Expo SDK 54 兼容矩阵内

| 候选 | ① New Arch | ② plugin/纯 JS | ③ 双端对等 | ④ 12 个月维护 | ⑤ 可退出 | ⑥ SDK 54 矩阵 |
|---|---|---|---|---|---|---|
| **现状：`react-native-webview` 13.15 + TradingView v27** | ✅ v13.15.0 README 明写 "supports both the old (paper) and **the new architecture (fabric)**" | ✅ **纯 autolinking，无 config plugin**；Expo 文档标 "Included in Expo Go" | ✅ RN-webview 自述 iOS/Android/Windows/macOS 兼容；**TradingView 官方担保 WebView 在 iOS+Android "fully supported and guaranteed to work"**（最低 Android 5.0）。🔴 **但本仓 Android 侧零实测证据** | ✅ 持续发版至 **16.0.0（2026-07-11）**。⚠️ 维护者官方表态 "limited time"、"issues will mostly serve as a discussion place" | ⚠️ 中：WebView 壳可换（→ KLineChart / Lightweight Charts），但 TradingView 的 study/drawing/i18n 能力面无等价替代 | ✅ **SDK 54 直接 pin 13.15.0** |
| `@shopify/react-native-skia` 自建 | ✅ 实质 New-Arch-only（Fabric `codegenConfig` + peer 要 Reanimated 4） | ✅ 无需 plugin（预编译二进制走 npm 依赖，CocoaPods/Gradle 自动解析）；**但有原生二进制 → 需 dev build/prebuild** | ✅ iOS 14+ / Android API 21+ 对等 | ✅ 极活跃（周下载 776k；2026-07 以来 8 个正式版） | ⚠️ 大：渲染底座，换 = 重写渲染层 | ⚠️ pin 2.2.12；**≥2.10 要 worklets 0.7.x**（脱 pin，Reanimated 官方兼容表允许） |
| `react-native-wagmi-charts` | ⚠️ **未找到官方声明**（README 零命中）；纯 JS，结构上不构成障碍 | ✅ 纯 JS | ✅ 对等（Web experimental） | ✅ 30 commits / 12 个月，最近 2026-09-07 | ✅ 小（组合式组件 + hooks）。⚠️ 传递依赖 `react-native-redash@18.1.5` 弱维护 | ✅ peer 全命中；README 明写 Reanimated 4 用法 |
| `victory-native` (XL) 41.26.0 | ⚠️ 纯 JS，继承 Skia/Reanimated/GH | ✅ 纯 JS（须先装 Skia 原生底座） | ✅ | ✅ 2026-05~08 连续发版 | ⚠️ 中（API 面较大） | ✅ **41.26.0 peer `skia>=1.2.3` 可配 2.2.12**；42.x 要 `>=2.6.0`（脱 pin） |
| `klinecharts`（+ WebView） | ➖ N/A（仍跑 WebView，同现状） | ✅ 纯 JS + WebView | ✅ 同现状 | ✅ 10.0.3（2026-08-27） | ✅ 高（开源 MIT 系） | ➖ 同现状。🔴 RN 落地社区包 `klinecharts-react-native` **周下载 4 / 单人** → 不满足 ④⑤，得自己写宿主 |
| `react-native-charts-wrapper` | ❌ **无 `codegenConfig`，legacy ViewManager 靠 interop**；README 零命中；New Arch PR 合并晚于最新 npm 发布 | ❌ 原生模块，需 prebuild，无 Expo plugin | ❌ 两套原生图表库（MPAndroidChart / iOS Charts），样式与行为天然不对等 | ❌ 弱（0.6.0→0.7.0 停摆 ~2.5 年） | ⚠️ 中 | ❌ 不在矩阵内 |
| `@stacklatte/chart-core` | ⚠️ README 未提 | ✅ 纯 JS（peer Skia） | ⚠️ 待查 | ❌ 首版 2026-05-08、**周下载 8**、单一 maintainer | ✅ 小 | ✅ peer `skia>=2.0.0` 可配 2.2.12 |
| `react-native-livechart` | ✅ README 明写 New-Arch-only、无 native module / Codegen surface | ✅ 纯 JS | ✅ | ✅ 4.21.0（2026-08-26） | ✅ 小 | ❌ peer 要 `skia>=2.6.0` + `worklets>=0.7.0` → **与 SDK 54 pin 冲突** |
| Lightweight Charts（Apache 2.0） | ➖ web 版走 WebView；原生 wrapper 是 Swift/Kotlin，无 RN 官方封装 | ➖ | ✅ 官方双端原生 wrapper | ✅ 5.2.1（2026-08-12，周下载 603k） | ✅ 高（Apache 2.0） | ➖ | 

**六判据的结论**：

- **现状（RN-webview + TradingView）六判据全绿**，唯一的黄灯是 ③ 的**执行面**——Android 本仓零实测证据（不是库不支持，TradingView 与 react-native-webview 都官方担保双端）。
- **原生候选里六判据全绿的，能力面全断档**（Skia / wagmi / victory 都零 indicator 零 drawing）；**能力面较全的，六判据不过**（`@stacklatte` 判据④⑤ 不过、`charts-wrapper` 判据①②③④ 全不过、`klinecharts` 的 RN 宿主包判据④⑤ 不过）。
- 也就是说：**六判据与能力面在原生候选上是互斥的**，当前没有任何一个候选两头都满足。

---

## 6. 关键事实与引证

### F1 — vendored TradingView v27 的内建 indicator：**110 个**

抽取方式（可复跑）：

```bash
cd packages/charting-library/vendor/v27/bundles && node -e '
const fs=require("fs");
const files=fs.readdirSync(".").filter(f=>f.endsWith(".js")&&!/^[a-z]{2}([_-][A-Za-z]+)?\./.test(f));
const set=new Set();
for(const f of files){const s=fs.readFileSync(f,"utf8");
  const re=/metainfo:\s*\{[\s\S]{0,4000}?description:\s*"([^"]{1,60})"/g;let m;
  while((m=re.exec(s))) set.add(m[1]);}
console.log([...set].sort().length);'
# → 110
```

> ⚠️ 口径说明：`getStudiesList()` 返回的是 study 的 **description**（本仓 catalog 守卫认这个），metainfo 里另有 `name` 字段，两者**不完全相同**（例：description `MACD` 对应 name `Moving Average Convergence/Divergence`）。上面抽的是 **description**，与运行时 catalog 同口径；按 `name` 抽也是 110 个。

完整名单（description，字典序）：

```
52 Week High/Low · Accelerator Oscillator · Accumulation/Distribution · Accumulative Swing Index · Advance/Decline ·
Anchored VWAP · Arnaud Legoux Moving Average · Aroon · Average Directional Index · Average Price · Average True Range ·
Awesome Oscillator · Balance of Power · Bollinger Bands · Bollinger Bands %B · Bollinger Bands Width · Chaikin Money Flow ·
Chaikin Oscillator · Chaikin Volatility · Chande Kroll Stop · Chande Momentum Oscillator · Chop Zone · Choppiness Index ·
Commodity Channel Index · Compare · Connors RSI · Coppock Curve · Correlation - Log · Correlation Coefficient ·
Detrended Price Oscillator · Directional Movement · Donchian Channels · Double EMA · EMA Cross · Ease Of Movement ·
Elder's Force Index · Envelopes · Fisher Transform · Guppy Multiple Moving Average · Historical Volatility ·
Hull Moving Average · Ichimoku Cloud · Keltner Channels · Klinger Oscillator · Know Sure Thing ·
Least Squares Moving Average · Linear Regression Curve · Linear Regression Slope · MA Cross · MA with EMA Cross · MACD ·
Majority Rule · Mass Index · McGinley Dynamic · Median Price · Momentum · Money Flow Index · Moving Average ·
Moving Average Adaptive · Moving Average Channel · Moving Average Double · Moving Average Exponential ·
Moving Average Hamming · Moving Average Multiple · Moving Average Triple · Moving Average Weighted · Net Volume ·
On Balance Volume · Overlay · Parabolic SAR · Pivot Points Standard · Price Channel · Price Oscillator ·
Price Volume Trend · Rate Of Change · Ratio · Regression Trend · Relative Strength Index · Relative Vigor Index ·
Relative Volatility Index · SMI Ergodic Indicator/Oscillator · Sessions · Smoothed Moving Average · Spread ·
Standard Deviation · Standard Error · Standard Error Bands · Stochastic · Stochastic RSI · SuperTrend · TRIX ·
Trend Strength Index · Triple EMA · True Strength Index · Typical Price · Ultimate Oscillator · VWAP · VWMA ·
Volatility Close-to-Close · Volatility Index · Volatility O-H-L-C · Volatility Zero Trend Close-to-Close · Volume ·
Volume Oscillator · Volume Profile Visible Range · Vortex Indicator · Williams %R · Williams Alligator ·
Williams Fractal · Zig Zag
```

✅ **`KDJ` 确实不在名单里**——印证 `chartStudyCatalog.ts:10-14` 的代码注释（同族最近的是 `Stochastic`）。
✅ `klinecharts` **有** KDJ（<https://www.klinecharts.com/en-US/guide/indicator>）——这是它对 TradingView 的唯一能力面优势点。

### F2 — vendored v27 的 line tool：**104 个 `LineTool*` id**

同法抽取（`/"(LineTool[A-Za-z0-9]+)"/g`）。含 Fib 全家（Retracement / Channel / Circles / Spiral / TimeZone / Wedge / SpeedResistanceArcs / SpeedResistanceFan / TrendBasedFibExtension / TrendBasedFibTime）、Elliott 全家（Impulse / Correction / Triangle / DoubleCombo / TripleCombo / Major-Minor-Subminuette Retr）、Gann（Fan / Fixed / Square / Complex）、Pitchfork（标准 / Inside / Schiff ×2 / Pitchfan）、形态（HeadAndShoulders / ABCD / Cypher / ThreeDrivers / TrianglePattern / 5PointsPattern / BarsPattern）、Position / Order / RiskRewardLong / RiskRewardShort、Volume Profile（Anchored / FixedRange / VbPFixed）、以及基础几何与标注类。
（少数条目是非绘图基础设施，如 `LineToolFloatingToolbarMoreMenu` / `LineToolsSynchronizer`。）

🔴 **当前 mobile UI 只暴露 1 个**（`trend_line`）——`left_toolbar` 已 disable（`chartHost.ts:143`）。
**这一条对裁决是双刃**：一方面说明「自建 drawing」的实际需求面远小于 104；另一方面说明「保留 TradingView」的边际收益里，剩下 103 个工具是**随时可开的存量**。

### F3 — HL 官方对 candle 的两条硬事实

| 事实 | 引文 | URL |
|---|---|---|
| `candleSnapshot` 上限 | "Only the most recent 5000 candles are available"；支持 interval = `1m,3m,5m,15m,30m,1h,2h,4h,8h,12h,1d,3d,1w,1M`（**14 档，与 §1.4 逐一对上**） | <https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint> |
| `candle` WS 订阅 | payload = `Candle[]`（`t/T/s/i/o/c/h/l/v/n`）。🔴 **官方未规定推送频率，也未给该订阅的限流** → 桥的高频压力**只能实测** | <https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions> |

### F4 — TradingView 官方：**不提供 native SDK，WebView 是官方唯一支持的移动路径**

> "Native wrappers for iOS or Android are **not provided**."
> "The libraries are **fully supported and guaranteed to work when running inside a WebView environment on both iOS and Android** platforms."
> — <https://www.tradingview.com/charting-library-docs/latest/mobile_specifics/>

官方同页给 Android WebView / iOS WKWebView / **React Native** 三份集成示例；示例仓 `tradingview/charting-library-examples` 的 RN 示例依赖 `react-native 0.71.2` + `react-native-webview ^11.26.1` + react 18.2.0（**陈旧，仅作参考壳**，<https://raw.githubusercontent.com/tradingview/charting-library-examples/master/react-native/package.json>）。

### F5 — 本仓自陈的三条证据缺口（in-repo，非外部）

| 缺口 | 出处 |
|---|---|
| K 线 spike **全程只在 iOS 模拟器**，真机复验列为「残留待验」 | `.scratch/mobile-chart-kline/FINDINGS.md:14,61` |
| **本机无 Android SDK**，「Android 运行验证留作 follow-up」 | `apps/mobile/FINDINGS.md:79-80` |
| TradingView 授权「已覆盖原生 App」是**口头确认**，同处注明「仓库无 LICENSE 文件」 | `.scratch/mobile-chart-kline/FINDINGS.md:63`；`.scratch/mobile-chart-kline/PRD.md:126` |

### F6 — 本决策**没有 ADR**

`docs/adr/` 下与图表相关的只有 **ADR-0040**（「移动端图表原语 = 手搓 react-native-svg，不引图表库」）。
ADR-0040 自己把 K 线划为例外：「**交互式图表（K 线/深度，pan/zoom/crosshair）仍走 ADR-0035 划出的独立 spike**，不被本 ADR 预先约束」（`docs/adr/0040-*.md:35`），并在 Considered Options 里写明「WebView 套 web 图表 — 否。…**仅在 TradingView 级复杂度才考虑**（另案）」（同文件 :30）。
→ 「mobile K 线 = WebView + TradingView」这条决策**当前只活在 `.scratch/mobile-chart-kline/PRD.md §2`，没有 ADR**。`apps/mobile/AGENTS.md:48` 的分叉表写的还是「图表 → 手搓 react-native-svg，不引图表库」，**与 K 线宿主的实际形态不一致**。🔴 无论 SIGLA-617 裁决是「换」还是「不换」，**都该补一条 ADR**。

---

## 7. 风险与未知

### 7.1 待 SIGLA-609 实测（本票不产出数字）

| # | 待测项 | 为什么本票测不了 | 建议方法 |
|---|---|---|---|
| 1 | WebView 启动耗时（首次创建 → first paint） | Android 官方只说 "heavy"，Apple 完全不提；无任何官方数字 | 扩 `tooling/mobile-performance/journey.yaml` 覆盖 Chart 屏；Android 用 `getUiThreadBlockingStartUpLocations()` + Perfetto，对比调/不调 `WebViewCompat.startUpWebView()` |
| 2 | 首启 zip 解压耗时（4.0MB / 582 文件，Hermes 纯 JS `fflate`） | 只在真设备冷启一次 | 在 `chartLibrary.ts` 的 `extract()` 两端打点，真机冷启测 |
| 3 | 内存增量（MB） | Android / Apple 均无官方数字 | Android：Memory Profiler + `dumpsys meminfo`（**renderer 是独立进程，须分进程统计**）；iOS：Instruments Allocations + 观察 content process |
| 4 | iOS content process 被回收率（白屏率） | Apple 不公开 Jetsam 阈值 | 低内存机型（iPhone SE / 8）长挂图表，统计 `webViewWebContentProcessDidTerminate` 触发率 |
| 5 | 桥 RTT 与 JSON 序列化占比 | react-native-webview 与 RN 官方均无 benchmark | spike：`injectJavaScript` 与 `postMessage` 各打 10k 条不同 size 的 payload，iOS/Android 各跑 |
| 6 | HL candle 实际推送频率 | 🔴 **HL 官方文档未规定** | 挂 BTC 1m 订阅计数 tick/s，高波动时段复测 |
| 7 | **JSC(4 层 JIT) vs Hermes(纯解释器) 在 indicator 热循环上的实际差距** | 无任何官方对比 | 同一段指标数学分别跑在 WebView 内与 RN 侧，同数据集对比 → **直接左右「搬回原生是收益还是倒退」** |
| 8 | Skia / victory-native / wagmi 的实际渲染帧率 | 拒绝引第三方 benchmark | 若 SIGLA-617 要认真评估自建，需先做最小 spike |

### 7.2 Android 敞口（本票能确认的**结构性**风险）

1. 🔴 **Android 7–9 上 WebView 版本 = 用户设备上 Chrome 的版本**（`legacy-os-behavior.md`），用户卸载 Chrome 更新即回落出厂版本。**Expo SDK 54 的下限正好是 Android 7**（<https://docs.expo.dev/versions/v54.0.0/>）。
2. 🔴 **无 GMS 的国行 ROM 不在 Google 的更新保证内**（保证只约束「shipping OS images which include GMS and the Play Store」）；OEM 自建分发，官方零兜底。
3. 🔴 **本仓 Android 侧 K 线零实测证据**：kline 全目录无 `Platform` 分支、无 Android 代码；spike 全程 iOS 模拟器；`apps/mobile/FINDINGS.md` 自陈无 Android SDK。→ **「Android 是否已经有问题」目前是未知，不是已知安全**。
4. Google 官方**没有**全局「最低 WebView 版本」政策，只有逐 feature 的 milestone 标注；官方正解是 **feature detection**（`WebViewFeature.isFeatureSupported`），不是版本判断。→ 想量化风险，只能**埋点上报 `WebViewCompat.getCurrentWebViewPackage()` 的 versionName 分布**。
5. WebView ≠ Chrome 的行为差异是官方承认的（不实现 Web Permissions API；"unexpected compatibility issues with Chromium changes"）→ **TradingView 在某个 WebView 版本上出问题，我们既无 release notes 可跟，也无版本回退手段**。

### 7.3 依赖侧风险

- `react-native-webview` 维护者官方表态："limited time"，优先 review/merge PR 而非解决 issue，"issues will mostly serve as a discussion place for the community" → **踩坑的官方立场是自己发 PR**。
- 13.15.0 发布于 **2025-06-08**，而上游已到 **16.0.0（2026-07-11）**；我们被 SDK 54 pin 在 13.15。升级要跨 3 个 major（v14 drop Android API<24、v16 **drop Paper**）。我们 New-Arch + iOS 15.1 无架构阻塞，但要逐条读 breaking change。
- `injectedJavaScriptBeforeContentLoaded` 在 Android 上官方承认 "not 100% reliable"——本仓当前**没用**它（只在 spike 的调试备忘里提过），但未来若要在 TV 脚本前注入配置，这条是雷。

### 7.4 授权侧未知（独立于技术选型）

| # | 未知 | 影响 |
|---|---|---|
| 1 | **License Agreement 原文我们手上没有**（`vendor/v27/` 无 LICENSE/NOTICE，590 文件全量 git 跟踪） | 所有条款讨论的前提是「我们确实获批过」，这一条目前**只有口头记录** |
| 2 | 「私有 monorepo 全量 vendored」是否符合 agreement 原文 | 公开条款只禁 **public** repo，`berthlab/berth` 是私有 → 字面不违反；但建议书面确认 |
| 3 | library 文件随 app bundle 分发是否算 redistribution | 官方明确支持 WebView 集成，但未正面表述这一层 |
| 4 | attribution 的最低标准（logo 大小/位置、WebView 内算不算「移动应用可见页面」） | 文档只说「取决于你的 license agreement，问 account manager」 |
| 5 | 「implementation environment is public（不在 paywall 后）」对我们的适用性 | Sigla 是公开产品，但登录后才可见的交易页值得明确一次 |
| 6 | Charting Library license 自身的终止/撤销条款 | 公开页零信息 → **若被撤销，我们的备胎是什么**（PRD 当年写的备胎是 KLineChart） |
| 7 | web 壳的「图上快捷下单」（`packages/widgets/src/tradingview/integration/quickOrderBridge.ts`）是否踩 Trading Platform 的付费线 | Advanced Charts vs Trading Platform 的分界正是下单能力；**mobile 侧不涉及**（只读行情屏），但 web 侧值得单独核 |

### 7.5 本文档的口径限制

- §2 的「能力覆盖」来自各库**官方文档 / README 关键词计数 / npm registry 元数据**，不是实机跑过。某个库若在未文档化的角落有部分能力，本文会漏。
- §6 F1/F2 的数字来自**对 vendor bundle 的正则抽取**，不是运行时 `getStudiesList()` 的返回。运行时数还受 `disabled_features` 与 `is_hidden_study` 影响，**可能略少于 110**。要精确数，需在设备上打一次 `study-catalog` 消息的长度（`chartHost.ts:153`）。
- 所有下载量 / 版本号取自 2026-09-11 的 npm registry 与 GitHub API 快照。
