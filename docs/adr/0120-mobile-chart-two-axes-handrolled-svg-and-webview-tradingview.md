---
status: accepted
date: 2026-09-11
supersedes: []
amends:
  - 0040-mobile-charting-primitive-hand-rolled-react-native-svg
superseded_by: []
amended_by: []
codified_in: []
---

# 移动端图表两轴定案：轻图维持手搓 react-native-svg，K 线维持 WebView + TradingView，图形栈上限两套

## Status

accepted（2026-09-11，wayfinder map [SIGLA-606](https://linear.app/forsigner/issue/SIGLA-606) 的决策票 [SIGLA-617](https://linear.app/forsigner/issue/SIGLA-617) grilling 产出）。

事实底座 = 两份 spike FINDINGS：[SIGLA-615](https://linear.app/forsigner/issue/SIGLA-615)（轻图底座，`docs/spikes/mobile-rn-libs/light-charts-FINDINGS.md`）与 [SIGLA-616](https://linear.app/forsigner/issue/SIGLA-616)（K 线宿主，`docs/spikes/mobile-rn-libs/kline-host-FINDINGS.md`）。

**部分 supersedes [ADR-0040](./0040-mobile-charting-primitive-hand-rolled-react-native-svg.md)** 的「反转触发条件」一条——详见下方决策 4。0040 的决策本体（手搓 `react-native-svg` path / 纯函数几何 + 单测 / 落点 `apps/mobile/src/ui/`）**原样维持**，并在新基线上重新举证。

**落定 [ADR-0035](./0035-mobile-ui-bespoke-primitives-on-nativewind-no-component-kit.md) §Considered Options 划出的两个另案之一**——「K 线/深度图（webview-TradingView vs 原生 chart 库，独立 spike/issue）」。另案之二「长列表性能（`@shopify/flash-list` vs `FlatList`）」仍开着，归 [SIGLA-610](https://linear.app/forsigner/issue/SIGLA-610)。

## 背景

`apps/mobile` 今天同时跑着两套完全不同的图形技术，各自的选型依据散在不同地方，其中一套根本没有 ADR：

| 轴 | 现状 | 依据 |
| -- | -- | -- |
| **轻图**（sparkline / 面积曲线 / funding 折线 / 概率折线 / 环形 gauge，共 **5 个**） | 手搓 `react-native-svg`，几何抽成纯函数 + vitest | ADR-0040 |
| **K 线** | `react-native-webview` 承载 vendored TradingView Advanced Charts v27 + 三条 JS 桥 | 🔴 **无 ADR**，只活在 `.scratch/mobile-chart-kline/PRD.md §2` |

两个触发本次复核的事实：

1. **ADR-0040 的反转触发条件被触发了。** 它当年写「mobile 长出需要交互（pan/zoom/crosshair）的图表，届时独立 spike 重评」。现在 `ProbabilityChart.tsx:7` 自陈推迟了 hover 读数，而 web 壳同一张图已有 `@visx` hover（十字线 + 时间戳 + 每线读数 chip + 图例数字跟随）——mobile 落后 web 一档，这是全仓轻图里唯一有需求文档背书的能力缺口。

2. **版本矩阵的门槛塌了。** SIGLA-615 判 `victory-native` 出局的硬红是「其 `useLinePath` 调 `@shopify/react-native-skia@2.6.0` 才引入的 `Skia.PathBuilder`，而 Expo SDK 54 pin `2.2.12` ⇒ 运行时 throw」。[SIGLA-625](https://linear.app/forsigner/issue/SIGLA-625) 把基线升到 **Expo SDK 57 / RN 0.86.3** 之后，SDK 57 pin 的是 `@shopify/react-native-skia@2.6.2`，`victory-native@42.0.1` 的 peer `>=2.6.0 <3.0.0` **满足**；Skia 自身 `2.10.0` 起要 `react-native-worklets >= 0.7.0` 的天花板在 worklets `0.10.1` 下也解开了。**候选集是真的重开了，不能拿 615 的结论直接继承。**

所以本 ADR 要回答的不是「要不要沿用旧决定」，而是**在 SDK 57 的新候选集上，两轴各自该选什么，以及两套栈是不是可接受的分工**。

## 决策

### 决策 1：轻图维持手搓 `react-native-svg`，在新基线上重新举证

候选集在 SDK 57 上重开后逐条过准入六判据（判据全文见 SIGLA-606），结论仍是维持——但理由**不是继承 ADR-0040**，是下面这四条：

1. **没有真痛点撑起换库。** 四个核心文件（`Sparkline` / `AreaCurve` / `areaCurveMath` / `FundingRateChart`）创建至今合计 **11 次 commit**，与图表能力有关的只有 **1 次**（SIGLA-559 的一行退化边界修：全平 series 不画退化面积）。其余全是 i18n / 主题 token / a11y / review 收口。维护账单是「一行」级别，不是「换库能省下的工作量」级别。

2. **判据⑤（可退出）在 `victory-native` 上是硬红，且代价具体可点名。** 三个纯函数模块 + **25 条 vitest** 在换库后全变死代码：`areaCurveMath`（12 例，含 SIGLA-559 的全平规则）、`fundingChartGeometry`（3 例，`zeroY` 是 signed funding 特有语义，由 `Math.min(0,…)/Math.max(0,…)` 撑开的域算出，不是 `height/2`）、`probabilityCurveMath`（10 例，咬合内核 `probabilityAxisMax` / `probabilityAxisTicks` 这两条**实测出来的 Polymarket 官方轴形态**）。通用图表库的归一化 / pad / y 轴反转 / 退化处理全归库内部决定，这些边界语义连同守住它们的用例一起删。

3. **`react-native-svg` 删不掉，所以引 Skia 是净增不是置换。** 非图表消费方 4 处：`ui/NavIcons.tsx`、`ui/Blockie.tsx`、`screens/trade/positions/share/PositionShareCard.tsx`、`screens/prediction/ProbGauge.tsx`。Skia 官方给的增量是 **iOS ≈6 MB / Android（AAB）≈4 MB 下载体积**，Android release 全 ABI APK **+41.3 MB**（`build-apk` skill 走的正是 universal APK，侧载包会实打实胖 40 MB）。换来的能力面（每帧重绘 / shader / 离屏）与轻图的需求面（数据变了才重绘）**不重叠**。

4. **判据④在 `victory-native` 上仍黄。** 1221★ / 83 open issues，节奏断续（`41.20.2` 2025-11-05 → `41.20.3` 2026-05-11 半年空窗），且 #644 / #637 正压在「按 x 选最近点」这条**我们唯一想要的能力**路径上，#644 自 2025-12 未修。

🔴 **被认真考虑并留下复核点的是 `react-native-wagmi-charts`，不是 Skia。** 它是唯一「零新增原生依赖」（画在已有的 `react-native-svg` 上）+ 自带最完整 crosshair / tooltip 套件的候选，Reanimated 4 兼容性已逐符号核过。本轮不准入的三条理由：25 条测试资产同样全丢；`3.0.x` 发布仅 2 周；其 `snapToPoint` **按设计每次 scrub 采样做一次 `runOnJS` 跨线程跳转**（源码注释自述 `scaleLinear` 上不了 UI 线程）——比本仓现有的纯 UI 线程 worklet 范式更贵。**评估它时不要因为星数最少就略过**（复核条件见决策 4）。

### 决策 2：手势读数自己写，零新增依赖，只给两张图

**能力面目标**：`ProbabilityChart`（prediction 概率图）与 `FundingRateChart`（资金费率图）追平 web 的 hover 读数。**`Sparkline` / `AreaCurve` / `ProbGauge` 明确不给**——`Sparkline` 是 58×26 的列表行迷你图，手指盖住整张图且要跟 `ScrollView` 抢手势；`AreaCurve` 是 portfolio 概览的装饰性面积图。

**实现范式定死**：走本仓已有的 `"worklet"` 纯函数 + RNGH + Reanimated 4 SharedValue 组合，现成模板是 `ui/percentSliderMath.ts` + `ui/usePercentSliderInteraction.ts`（下单百分比滑杆，15 例 vitest）。命中测试（按 x 二分最近点）**必须抽成纯函数模块 + vitest**，与 `areaCurveMath` / `probabilityCurveMath` 同层。Reanimated 4 官方文档明确支持在 worklet 里驱动 `react-native-svg` 的 geometry / appearance props。

**这条同时是对第三方库读数能力的拒绝理由**：`victory-native` / `wagmi-charts` / `react-native-graph` 的内置读数（`PriceText` / `DatetimeText`）会把**金额格式化**一起接管，而本仓格式化统一在 `apps/mobile/src/platform/format/`，`apps/mobile/AGENTS.md` 明写「别再开第二处」；且它们的读数是**对 DTO 的展示派生**，绕开根宪法「派生归读模型」（公式归 `domain/calculators/`，UI 只留格式化）。手搓路径上这条是靠纯函数 math 模块守住的。

### 决策 3：K 线维持 `react-native-webview` + TradingView，并追认为正式决策

**能力面断档是数量级的，不是程度问题。** 现有宿主的 indicator 目录是运行时 `w.getStudiesList()` **全量开放的 110 个内建指标**（`kline/chartHost.ts:153`，含搜索 + `All`/`Added` 过滤 + 逐项 toggle 的完整 UI），drawing 是 **104 个 `LineTool` 的存量**（UI 当前只开 `trend_line` 一个，但带完整序列化 `getLineToolsState()` ↔ `applyLineToolsState()` + 按 **network × perp/spot × coin** 分桶的 AsyncStorage 持久化）。指标计算全部在 TradingView 内部——**本仓一行 indicator 数学都没写**。

`@shopify/react-native-skia`（零图表能力，纯 2D 绘图原语）/ `react-native-wagmi-charts`（零 indicator、零 drawing，**连 pinch-zoom / pan 都没有**）/ `victory-native XL`（零 indicator、零 drawing）在这两项上**都是完全的零**。RN 原生生态里六判据与能力面互斥：唯一自带指标的 `@stacklatte/chart-core` 周下载 8 / 单一 maintainer（判据④⑤不过）；能力最全的 `klinecharts`（30 指标 + overlay 画线）是 canvas 库，落 RN **仍必须 WebView**。

**TradingView 官方明说不提供 native SDK**，WebView 是它唯一支持且 "guaranteed to work on both iOS and Android" 的移动路径——**现架构不是绕道，是官方推荐路径**。

📌 **性能不是换原生的理由，可能反而相反**：Apple 官方确认 WKWebView 内 JIT 正常可用（JSC 四层 JIT，只有 Lockdown Mode 关闭），而 RN 侧的 Hermes 是 AOT 字节码 + **纯解释器**。把 110 个指标的数学搬回 RN 侧不一定更快。

🔴 **已认的风险，写明不是掩盖**：① Android 7–9 上 System WebView 版本 = 用户设备上 Chrome 的版本（可被回滚到出厂版），而 Expo 的 Android 下限正好在这一档；② 无 GMS 的国行 ROM 不在 Google 的 WebView 更新保证内；③ Google 没有全局「最低 WebView 版本」政策，官方正解是 feature detection；④ **本仓 Android 侧 K 线零实测证据**（`kline/` 全目录无 `Platform` 分支，spike 全程 iOS 模拟器）。

### 决策 4：复核触发条件（两轴各一组）

ADR 的价值在于下次有人想翻时要跨的门槛。**触发任意一条 ⇒ 重开该轴的选型，不触发 ⇒ 不重开。**

**轻图（取代 ADR-0040 原有的反转触发条件）**：

1. 产品要求**多图同屏 + 60fps 连续手势**（如 K 线换原生、深度图实时重绘）；或
2. 本仓实测证明 svg `<Polyline>` / `<Circle>` 路径在低端 Android 上掉帧（实测归 [SIGLA-632](https://linear.app/forsigner/issue/SIGLA-632)；**注意报红的第一修法是几何合并，不是换库**，见 Consequences）；或
3. 轻图长出**坐标轴 / 图例 / 多 y 轴 / brush 选区**这类通用图表语法面——届时的战场是 `victory-native`，不是 Skia 裸画布；或
4. `react-native-wagmi-charts` 满 12 个月维护且 #209（大数据集性能）/ #187（`LineChart` 内存泄漏）关闭，同时本仓自写 crosshair 的维护成本被实证高于预期。

**K 线**：

1. TradingView 变更授权条款，使本仓用法（公司 + 公开产品 + 移动 App WebView + 自备 HL 数据 + 保留 TV logo）不再免费；或
2. Android 侧实测出 WebView 宿主不可接受的失败率——**前提是先有崩溃遥测**（归 [SIGLA-626](https://linear.app/forsigner/issue/SIGLA-626)，本条在遥测上线前不可能被触发，这本身就是排序依据）；或
3. 产品要求 K 线与 RN 侧 UI 做**逐帧联动**（如订单线拖拽跟手），WebView 桥延迟成为瓶颈。

### 决策 5：图形栈上限两套，引入第三套渲染器必须先写新 ADR

决策 1 + 决策 3 之后，`apps/mobile` 的图形栈是 **2 套**：`react-native-svg`（轻图 + 4 处非图表消费方）与 `react-native-webview`（K 线宿主）。两套各有不可替代的理由，**不构成碎片化**。

🔒 **这是约束不是描述**：引入**第三套渲染器**（Skia / canvas / WebGL / 任何自带渲染后端的图表库）必须先写新 ADR 推翻本条，不得以「就加个库画个 gauge」的增量方式进来。

本条与决策 1 解耦——**即使将来轻图真换成了 Skia**，它也成立（那时是 `react-native-svg` 的图表消费方退场，栈数不变；4 处非图表消费方若仍在，栈数就是增加，同样要过本条）。

## Considered Options

- **轻图换 `victory-native` v42** — 否。判据⑥在 SDK 57 上已经过了（peer `skia >=2.6.0 <3.0.0` vs pin `2.6.2`），但判据⑤硬红（25 条 vitest 全丢，含内核咬合的 Polymarket 轴形态）、判据④黄（83 open issues，#644 正压在唯一想要的能力上），且继承 Skia 的 6MB/4MB 净增体积。
- **轻图换 `@shopify/react-native-skia`（只当 painter，几何纯函数不变）** — 否。这是唯一能保住 25 条测试的重型替代（Skia `<Path path="M…">` 直吃 SVG path 字符串），判据⑤只是中等而非红。但它付的是**净增一整套原生渲染栈**的代价，换来的优势面（每帧重绘 / shader / 离屏）与轻图需求面不重叠。🔴 且它的失败模式是**静默的**：peer 标 `peerDependenciesMeta.optional: true`，pnpm 不报错，运行时只打一条 `console.error` 然后 Skia 对象在 worklet 里失效——任何换 Skia 的结论都必须附新基线实机验证，本轮没有理由付这个验证成本。
- **轻图换 `react-native-wagmi-charts` v3** — 否，但**留复核点**（决策 4 轻图第 4 条）。零新增原生依赖 + 最完整 crosshair 套件是结构性优势，挡住它的是测试资产、2 周龄、以及 `snapToPoint` 每次 scrub 跨线程 `runOnJS` 比本仓现有 UI 线程 worklet 范式更贵。
- **轻图换 `react-native-graph`** — 否。判据⑥红（`@shopify/react-native-skia` 完全不在它的 `peerDependencies`，但 `src/` 有 5/11 文件 import 它 ⇒ 零版本护栏），判据④红（`1.1.0` 2024-03 → `1.2.0` 2026-04 两年空窗），且**能力面覆盖不了本仓 5 个图中的 3 个**（只有单线曲线图，做不了 funding 双系列 / 概率多线 / `ProbGauge` 环形）。
- **K 线换原生 RN 图表库** — 否。见决策 3：indicator 与 drawing 上所有原生候选都是完全的零，且 TradingView 官方不提供 native SDK。
- **K 线换 `klinecharts`** — 否。它是能力最全的开源候选（30 指标 + overlay 画线），但**是 canvas/browser 库，落 RN 仍必须 WebView** ⇒ 换掉的只是 WebView 里装的东西，付出重写三条 JS 桥 + 丢掉 110 指标 / 104 画线工具的代价，换来一个仍在 WebView 里的更弱的图。
- **轻图与 K 线共底座（轻图换 Skia、K 线也换原生 Skia，栈数 3→2）** — 否。这是唯一在算术上说得通的「共底座」组合，但它的前提是 K 线换原生，而决策 3 已否。**单独把轻图换 Skia 而 K 线留 WebView 是最差的组合**：付出第三套栈的代价（`react-native-svg` 因 4 处非图表消费方删不掉），拿到零已证实收益。

## Consequences

- **零新增依赖。** 两轴都维持现有技术，`apps/mobile/package.json` 不动。
- **手势读数是自己的工程量，不是白拿的库能力。** 命中测试纯函数 + 两张图的接线归实现票（SIGLA-617 已切）。这是本决策认下的主要成本。
- **`apps/mobile/AGENTS.md` 的分叉表必须改。** 原文「图表 | 手搓 react-native-svg（`src/ui/Sparkline` / `AreaCurve`，纯函数 math + vitest），不引图表库 | ADR-0040」只描述了两轴中的一轴，与实际形态不符——K 线走 WebView + TradingView 这件事在表里完全不可见。本 ADR 同批修正。
- **`FundingRateChart` 的 168 个 `<Circle>` 是已知的、有量级的性能疑点，但与选型无关。** `range="1h"` 时按数据点逐点渲 `<Circle>`（Fabric 下每个是一个 shadow node，点数上限来自 `contexts/perps/src/domain/entities/MarketFundingHistory.ts:25-27`）。🔴 **报红的第一修法是把 168 个节点合并成单条 `<Path>`（每点一段 `m …a` 圆弧子路径）或改 `strokeDasharray` 点线——单节点、零依赖、纯函数层可测，不是换库。** 已切独立实现票，不 blocked-by SIGLA-632：它是净优化，实测红绿都该做，数字只决定它排多前。
- 🔴 **TradingView vendor 的授权凭据缺失，是合规债不是技术债。** `packages/charting-library/vendor/v27/`（21 MB 原始 / 582 个 `bundles/*`，590 文件全量 git 跟踪）**无 LICENSE / NOTICE**，仓内只有一条 2026-07-06 的口头确认记录。本仓用法按 TradingView 公开条款是免费且官方支持的（logo 已按要求保留），但**凭据必须补**。已切独立实现票，与技术选型正交——不让这份 ADR 卡在一件我们控制不了的事上。
- **本 ADR 不覆盖**：长列表虚拟化（ADR-0035 的另案之二，归 SIGLA-610）、组件层 kit（归 [SIGLA-614](https://linear.app/forsigner/issue/SIGLA-614)）、图表相关的日期时间库选型（K 线时间轴归 TradingView 内部、轻图时间轴已走 `i18n.date`，剩余问题已从 map 的 fog 毕业成独立票）。
- **金融硬规则边界不变**（沿用 ADR-0040）：图表是展示终点，`Number()` 转换只发生在喂图前的展示边界；坐标几何是展示用 number 运算（视口像素，金融算术白名单之外）；任何**参与运算**的金额仍全程 BigNumber，由数据层守。
