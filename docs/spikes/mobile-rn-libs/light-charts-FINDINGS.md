# Spike：mobile 轻图底座选型（SIGLA-615）

**票**：[SIGLA-615] 轻图底座选型：svg 手搓 / Skia / victory-native（父票 SIGLA-606 · 裁决归 SIGLA-617）
**日期**：2026-09-11
**范围**：`apps/mobile` 的**轻图**（sparkline / 面积曲线 / funding 折线 / 概率折线）。K 线宿主归 SIGLA-616，性能实测归 SIGLA-609。
**没做的事**：未装任何依赖、未改 `apps/mobile` 任何代码、未跑本仓性能实测（标注「待实测」交 SIGLA-609）。

---

## 1. 结论摘要

**维持自建 `react-native-svg` 手搓（ADR-0040 的决策本体继续成立），但不是「默认继承」——理由重新举证如下：**

1. **没有真痛点撑起换库。** 四个核心文件（`Sparkline` / `AreaCurve` / `areaCurveMath` / `FundingRateChart`）创建至今合计 **11 次 commit**，其中与「图表能力」有关的只有 1 次（SIGLA-559 的**一行**退化边界修），其余全是 i18n / 主题 token / a11y / review 收口。维护成本实证接近零。
2. **唯一有案可稽的能力缺口是「拖动读数 / crosshair」**，且只在 prediction 概率图上有设计稿依据（`ProbabilityChart.tsx:7` 自己写明了推迟）。这个缺口**换任何库都不是最短路径**——本仓已有 Reanimated 4 + worklets + RNGH 驱动纯函数 math 的成熟范式（`usePercentSliderInteraction.ts` + `percentSliderMath.ts`），而 Reanimated 4 官方文档明确支持驱动 `react-native-svg` 的几何与外观 props。补 crosshair = **零新依赖**。
3. **换 Skia 系是净增一套渲染栈，不是替换。** `react-native-svg` 有 4 处**非图表**消费方（`NavIcons` / `Blockie` / `PositionShareCard` / `ProbGauge`），删不掉。引 Skia 后本仓同时有 svg + Skia + WebView **三套**图形技术，代价是 iOS +6MB / Android +4MB 下载体积（官方数字）+ ~440MB node_modules + Android 构建要 NDK，换来的是本仓**当前不需要**的能力。
4. **测试资产是硬约束。** `areaCurveMath` / `fundingChartGeometry` / `probabilityCurveMath` 三个纯函数模块 + 25 条 vitest 用例，在「维持自建」和「Skia 只当 painter」两条路下 100% 保住；在 victory-native / wagmi-charts / react-native-graph 三条路下**全部变成死代码**——这三个库都是「喂数据、库画图」的 opinionated API，几何归一化由库内部决定。
5. **版本矩阵已经把 victory-native 挡在门外，且踩中一个静默陷阱。** Expo SDK 54 钉 `@shopify/react-native-skia@2.2.12`；`victory-native@42.x`（latest）要求 skia `>=2.6.0 <3.0.0`，其 `useLinePath` 实际调用 skia 2.6.0 才引入的 `Skia.PathBuilder` —— 在 2.2.12 上是**运行时 throw**。更糟的是 `npx expo install victory-native` **解析不到任何 pin**（不在 bundledNativeModules 里），直接落到 npm latest = 那个会炸的版本。要留在 SDK 54 只能用 `victory-native@41.26.0`，引入当天就落后一个 major。

6. **最强的那个替代不是 Skia，是 `react-native-wagmi-charts`——但它本轮仍不过。** 它是唯一「零新增原生依赖」（画在已有的 `react-native-svg` 上）+ 自带最完整 crosshair/tooltip 套件的候选，且其 Reanimated 4 兼容性已在 shipped 代码里核实通过（§6.7）。挡住它的是三条：25 条测试资产全丢、`3.0.0` 仅 2 周龄且无人在 SDK 54 pin 上验证过、以及它两条长期未修的 issue（#209 大数据集性能、#187 内存泄漏）与「每次 scrub 采样跨线程 `runOnJS`」的设计恰好压在交易图的命门上——**比本仓现有的 UI-线程-worklet 范式更贵**。

**反转触发条件**（写进 ADR，供 SIGLA-617 引用）：
- 产品要求**多图同屏 + 60fps 连续手势**（如 K 线换原生、深度图实时重绘）；或
- SIGLA-609 实测证明 svg `<Polyline>`/`<Circle>` 路径在低端 Android 上掉帧；或
- 轻图需求长出坐标轴 / 图例 / 多 y 轴 / brush 选区这类「通用图表语法」面（届时是 victory-native 而非 Skia 裸画布的战场）。

---

## 2. 现有手搓实现的痛点盘点（先做这条）

### 2.1 实际清单：不是 3 个图，是 5 个

票面列了 3 个，实盘 5 个（同属「手搓 react-native-svg」这套）：

| # | 组件 | 位置 | 形态 | 消费方 |
|---|---|---|---|---|
| 1 | `Sparkline` | `apps/mobile/src/ui/Sparkline.tsx:18-42` | 58×26 固定宽迷你折线 + 渐变 | `screens/earn/VaultTab.tsx:141`（vault 列表行） |
| 2 | `AreaCurve` | `apps/mobile/src/ui/AreaCurve.tsx:19-54` | onLayout 自适应宽面积图 | `screens/portfolio/AccountValueRegion.tsx:85`、`screens/earn/VaultTab.tsx:82`、`screens/earn/VaultDetailScreen.tsx:253` |
| 3 | `FundingRateChart` | `apps/mobile/src/screens/chart/FundingRateChart.tsx:32-92` | 双系列折线 + 零轴虚线 + 逐点 `<Circle>` | `screens/chart/ChartFundingHistory.tsx:119` |
| 4 | `ProbabilityChart` | `apps/mobile/src/screens/prediction/detail/ProbabilityChart.tsx:34-140` | **多线**概率图 + Y 轴刻度 + 单线渐变 | prediction 详情页 |
| 5 | `ProbGauge` | `apps/mobile/src/screens/prediction/ProbGauge.tsx` | 环形 gauge（非折线） | prediction 卡片 |

**票面遗漏的第 4 个是规模最大的一个**（多线、自适应轴、刻度栏），它的存在会影响"换库"的迁移成本估算——见 §5。

配套的纯函数几何模块（全部 React-free + vitest）：

| 模块 | 行数 | 测试用例 |
|---|---|---|
| `apps/mobile/src/ui/areaCurveMath.ts` | 58 | `areaCurveMath.test.ts` 12 例 |
| `apps/mobile/src/screens/chart/fundingChartGeometry.ts` | 43 | `fundingChartGeometry.test.ts` 3 例 |
| `apps/mobile/src/screens/prediction/detail/probabilityCurveMath.ts` | — | `probabilityCurveMath.test.ts` 10 例 |
| `apps/mobile/src/ui/percentSliderMath.ts` | 51 | `percentSliderMath.test.ts` 15 例（**不是图表**，见 §5.3） |

### 2.2 维护成本：git 实证近乎为零

逐文件 `git log --follow`：

| 文件 | commit 数 | 明细 |
|---|---|---|
| `ui/Sparkline.tsx` | **1** | `fc6ec867a` 创建。创建后零改动。 |
| `ui/AreaCurve.tsx` | 2 | `53cdcfcef` 创建（portfolio）、`fc6ec867a` 收敛（earn） |
| `ui/areaCurveMath.ts` | 2 | `53cdcfcef` 创建、`e73382489` **一行**边界修（SIGLA-559） |
| `screens/chart/FundingRateChart.tsx` | 6 | `e924a6b1c` 创建（SIGLA-479）、`9b684b60d` a11y、`1e0f1dab5`「perf」、`103d77925`+`f7e6aae91` 主题 token（SIGLA-520）、`88aabbd36` review 收口 |

两个需要点名的：

- **`1e0f1dab5 perf(mobile): streamline funding chart rendering`** —— 名字带 perf，但 diff 实为：把本地 `formatTime` 换成 `i18n.date`（i18n 格式化收敛）+ 把 `<Circle>` 的 key 从 `${row.time}-${index}` 简化成 `row.time`。**不是渲染性能问题，图表库也解决不了。**
- **`e73382489 fix(mobile): align vault summary and flat charts (SIGLA-559)`** —— `areaCurveMath.ts:54` 加一行 `if (points.every((point) => point.y === first.y)) return "";`：全平 series 不该画退化面积。这是**业务边界语义**，换任何库都得自己表达（多数库会画出一条贴底的实心块）。

结论：**手搓的维护账单是「一行」级别的，不是「换库能省下的工作量」级别的。**

### 2.3 真痛点 A（唯一有案可稽）：零手势读数，且双端能力不对等

- 五个图**全部零手势**，无 crosshair / tooltip / 拖动读数。
- `ProbabilityChart.tsx:7` 自带注释，明写这是**主动推迟**而非遗漏：
  > `// 首版不做 hover/crosshair 读数：稿有，但触摸读数要一整套手势 + 命中测试，超出「只读面首版」的范围。`
- 同一张图在 **web 壳已经有 hover 读数**（`apps/web/package.json:99-104` 的 `@visx/*`；需求见 `.scratch/prediction-probability-chart/PRD.md:52-57` 与验收项 `:134`「hover：十字线 + 时间戳 + 每线读数 chip + 右侧褪色 + 图例数字跟随」）。
- ⇒ **mobile 落后 web 一档**，这是本盘点里唯一能拿出需求文档做背书的缺口。

**但它不构成换库理由**——理由见 §6.1（本仓已有同构范式 + 官方支持）。

### 2.4 真痛点 B（有量级、待实测）：FundingRateChart 的逐点 `<Circle>`

`FundingRateChart.tsx:75-88` 在 `showFundingSigns` 为真时，按数据点数逐点渲 `<Circle>`：

```tsx
{showFundingSigns &&
  geometry.points.map((point, index) => { ... <Circle key={row.time} ... /> })}
```

点数上限来自 `contexts/perps/src/domain/entities/MarketFundingHistory.ts:25-27`：

| range | bucket | lookback | 上限点数 |
|---|---|---|---|
| `1h` | 1h | 7d | **168** |
| `8h` | 8h | 30d | 90 |
| `1d` | 1d | 90d | 90 |

⇒ `range="1h"` 时该图会挂 **168 个原生 SVG 子节点**（Fabric 下每个 `<Circle>` 是一个 shadow node）。这是全仓轻图里唯一有数量级的性能疑点。

🔴 **待实测（SIGLA-609）**：低端 Android 上这 168 个节点的挂载耗时与切 range 时的重挂开销。
🔴 若实测报红，**第一修法不是换库**，是把 168 个 `<Circle>` 合并成一条 `<Path>`（每点画一个 `m …a` 圆弧子路径）或改用 `strokeDasharray` 点线 —— 单节点，零依赖，纯函数层可测。

### 2.5 次级观察（都是一行级别，与选型无关）

| 观察 | 位置 | 性质 |
|---|---|---|
| 无降采样守卫：`accountValueHistory` 原样喂图，range 含 `"allTime"`，HL 回传长度不设上限 | `AccountValueRegion.tsx:36,74` | 渲染结果是**单条 `<Polyline>`（一个原生节点）**，成本在 JS 侧 O(N) 字符串拼接。待实测，量级大概率无害 |
| 固定 `viewBox` + `preserveAspectRatio="none"`：`CHART_WIDTH = 320` 写死 | `FundingRateChart.tsx:11,54-56` | 非 320pt 宽屏上线宽被横向拉伸。视觉瑕疵，改成 `AreaCurve` 的 onLayout 范式即可 |
| range 切档无过渡动画（1D/1W/1M/All、1h/8h/D） | 全部 | 体感项，非缺陷。Reanimated 4 可直接补 |

### 2.6 **不是**痛点的几条（要明说，否则会被当成换库理由）

- ❌ **「实时数据高频更新」在轻图上不存在。** 轻图数据源**全部是 React Query 轮询，非 WS 推送**：
  - funding：`contexts/perps/src/headless/hooks/market-data/useMarketFundingHistory.ts:38` `staleTime: 5 * 60 * 1000`（5 分钟）
  - portfolio history / vault snapshot：同为请求驱动的快照数组
  - 真正的高频推送（candle）在 **WebView 里的 TradingView**，不归本票（SIGLA-616）
- ❌ **包体积**：现状零新增依赖（`react-native-svg` 本来就在，8 处非图表消费方）。
- ❌ **维护成本**：见 §2.2。
- ❌ **崩溃 / 线上错误**：Linear 无任何指向这五个图的 bug 票；唯一的图表 bug（SIGLA-559）已修且是一行。

---

## 3. 候选逐条过准入六判据

### 3.0 判据基准：Expo SDK 54 的版本矩阵（本节所有判断的锚）

来源：`https://raw.githubusercontent.com/expo/expo/sdk-54/packages/expo/bundledNativeModules.json`

```json
"react-native-gesture-handler": "~2.28.0",
"react-native-worklets": "0.5.1",
"react-native-reanimated": "~4.1.1",
"react-native-svg": "15.12.1",
"react-native-webview": "13.15.0",
"@shopify/react-native-skia": "2.2.12",
```

🔴 **本仓 `apps/mobile/package.json` 与这份 pin 逐条完全一致**（svg 15.12.1 / reanimated ~4.1.1 / worklets 0.5.1 / gesture-handler ~2.28.0）——即当前处在 SDK 54 矩阵正中央。

⚠️ **`victory-native` / `react-native-wagmi-charts` / `react-native-graph` 不在这份清单里，但这本身不算负面证据**——该文件只覆盖 Expo 自己 vendored 的**原生**模块，纯 JS 库本来就不该在。对它们，判据 6 的真实口径是：**自己的 peer 范围与实际 import 能否对上上面那几个被 pin 死的原生包**。方法论详述见 §6.7b。（Expo 并不发布三方库兼容清单——任何「在 Expo 54 兼容集内」的说法都引了一个不存在的东西。）

### 3.1 对照表

| 判据 | ① 维持 `react-native-svg` 手搓 | ② `@shopify/react-native-skia`（自建，Skia 当 painter） | ③ `victory-native` v40+ | ④ `react-native-wagmi-charts` | ⑤ `react-native-graph` |
|---|---|---|---|---|---|
| **1. New Arch 官方支持** | ✅ **唯一有一手声明的**：README「Fabric is React Native's new rendering system. As of version `13.0.0` of this project, Fabric is supported only for react-native 0.69.0+」；RN Directory `newArchitecture: true` | ⚠️ **无一手声明**（官方 installation 文档与 README 全文不提 Fabric / New Arch / bridgeless）。仅 RN Directory 标 `newArchitecture: true`。实务上无争议（2.x 要求 RN≥0.79，且 2.10.0 的 NativeState 迁移本身就是 New Arch 工作） | ⚠️ 纯 JS，发布包零原生代码 → 自身无 New Arch 面；继承 skia + reanimated + GH。RN Directory 无该字段 | ⚠️ 纯 JS，零原生代码。🔴 **完全未收录进 RN Directory**（`?search=wagmi-charts` → `total: 0`） | ⚠️ 纯 JS，零原生代码。RN Directory `newArchitecture: false` + 评分注记「New Architecture support unknown」（= 未声明，非否定） |
| **2. Expo plugin / 纯 JS** | ✅ Expo 官方 SDK 参考三方库条目；**Included in Expo Go** | ✅ Expo 官方 SDK 参考三方库条目；**Included in Expo Go**；`npx expo install @shopify/react-native-skia` | ✅ 纯 JS（无 plugin），但需先装 skia → 继承 ② 的条件 | ✅ 纯 JS | ✅ 纯 JS，但需先装 skia |
| **3. iOS + Android 对等** | ✅ Expo 文档平台行：Android, iOS, macOS, tvOS, Web | ✅ 双端一等。⚠️ Android 构建**要求装 NDK 并设 `$ANDROID_NDK`**（影响 EAS/CI 镜像）；Proguard 要加 `-keep class com.shopify.reactnative.skia.** { *; }`；min iOS 14 / Android API 21 | ✅ 纯 JS，双端一致 | ⚠️ **两个 Android-only 未修 bug**：#190 crosshair 在 Modal 内失效、#188 最后一个点游标位置错（均 2024 年开至今）。iOS 是事实基准平台 | ⚠️ 未声明差异，但 #120「RNSKIA: Could not retrieve drawable from CAMetalLayer」是 **iOS 专属** Skia 崩溃，2025-01 开至今 |
| **4. 近 12 月维护** | ✅ latest `15.15.5` @ 2026-05-11；GitHub pushedAt 2026-08-20；Software Mansion 维护 | ✅ latest `2.11.2` @ 2026-09-01；pushedAt 2026-09-08；8560★ / 40 open issues；**7 周 8 个稳定版**，最健康 | ⚠️ latest `42.0.1` @ 2026-08-31；1221★ / **83 open issues**（Skia 的 1/7 星数背 2 倍 issue）。节奏断续：`41.20.2` 2025-11-05 → `41.20.3` **2026-05-11**（半年空窗） | ✅ 最后 commit 2026-09-07；latest `3.0.1` @ 2026-09-04；714★ / 12 个真 open issue。持续维护 | ⚠️ latest `1.4.0` @ 2026-08-24；2616★。🔴 **`1.1.0`(2024-03) → `1.2.0`(2026-04) 两年空窗**，2026-04 才「reboot」；backlog 里 2023–2024 的 issue 无人 triage |
| **5. 可退出** | ✅ **代价为零**：已在仓，纯 JSX + 纯函数，无锁定 | ⚠️ 中等：Skia 只当 painter 的话几何层不变，退出 = 换回 `<Svg>` 渲染器；若用了 Skia 独有能力（shader / blur / 离屏）则退出成本陡增 | 🔴 高：几何/轴/交互全归库，退出 = 重写图 + 重建被删的纯函数测试 | 🔴 高：同 ③，且 API 面更 opinionated（`<CandlestickChart>`/`<LineChart>` 整块） | 🔴 高：同 ③ |
| **6. 在 SDK 54 矩阵内** | ✅ **就是矩阵本身**（`15.12.1` 精确匹配 pin） | ⚠️ **只能用 `2.2.12`**（SDK 54 的 pin）。latest `2.11.2` peer 要 `react-native-worklets >= 0.7.0` vs SDK 54 pin `0.5.1`。🔴 **且这些 peer 标了 `peerDependenciesMeta.optional: true` → pnpm 不报错，运行时才 `console.error` 后静默失效**（§6.5） | 🔴 **latest 运行时炸**：peer `skia ">=2.6.0 <3.0.0"` vs pin `2.2.12`，且 `useLinePath` 调 skia 2.6.0 才有的 `Skia.PathBuilder`。`npx expo install` 解析不到 pin，直落 latest（§6.6） | ⚠️ peer 全 `*` = 零机器约束，但**实测代码可用**：`3.0.x` 已按 Reanimated 4 重建，零 `useAnimatedGestureHandler`，GH v2 Gesture API，所用 Reanimated 符号在 4.1.1 全在；redash 18.1.5 同样只用尚存 API（§6.7）。剩余风险是**开发矩阵漂移**——上游对着 RN 0.86 / Expo 57 / Rea 4.5.1 / worklets 0.10.1 开发，**没人在 SDK 54 的老 pin 上测过 3.0.1** | 🔴 peer 只写 `react`/`react-native`/`react-native-reanimated: "*"`，**`@shopify/react-native-skia` 完全不在 peerDependencies**，但 `src/` 有 5/11 文件 import 它 → pnpm 不会警告，strict hoisting 下直接 resolve 不到。（worklets peer 是 PR #130 于 2026-08-24 **主动移除**的，那一条反而对本仓有利） |

### 3.1a 补一行决定性的（不在六判据里，但比任何一条都重要）

| | ① svg 手搓 | ② Skia 自建 | ③ victory-native | ④ wagmi-charts | ⑤ react-native-graph |
|---|---|---|---|---|---|
| **渲染器** | react-native-svg（**已在仓**） | Skia | Skia | **react-native-svg（已在仓）** | Skia |
| **新增原生依赖** | **0** | skia | skia | **0** | skia |
| **新增下载体积** | **0** | +6MB iOS / +4MB Android | 同 ② | **0** | 同 ② |
| 覆盖本仓 5 个图？ | ✅ 已覆盖 | ✅ | ✅（Line/Area/Bar/Scatter/Pie/Candlestick） | ✅ Line + Candlestick | 🔴 **仅单线曲线图**，覆盖不了 funding 双系列 / 概率多线 / ProbGauge |

🔴 **`react-native-wagmi-charts` 是唯一「零新增原生依赖 + 自带 crosshair/tooltip」的候选**——它画在 `react-native-svg` 上，本仓已有。这是它相对 ③⑤ 的结构性优势，评估时不能因为它星数最少就略过。

### 3.2 逐条裁决

- **① 维持手搓** —— **六判据全绿**，且是唯一「判据 5 代价为零」的选项。
- **② Skia（自建）** —— 六判据可过，但必须锁 `2.2.12`，且判据 1 只有二手证据。判据 6 是「过但受限 + 有静默失效陷阱」。技术上唯一值得认真考虑的重型替代。
- **③ victory-native** —— **判据 6 报红**（latest 在 SDK 54 上运行时 throw，且 `expo install` 解析不到 pin 会直接装上那个会炸的版本），判据 5 报红，判据 4 黄（半年空窗 + 83 open issues，其中 #644/#637 正好在「按 x 选最近点」这条**我们唯一想要的能力**路径上，#644 自 2025-12 未修）。**不准入。**
- **④ wagmi-charts** —— 判据 1/4/5 之外都能过，**且是零新增原生依赖**。但：判据 1 无任何声明且**未收录 RN Directory**；判据 5 报红（测试资产全丢）；判据 4 黄（`3.0.0` 仅 2 周龄，且 #209「Severe performance issues with larger data sets」与 #187「LineChart Memory Leak」两条长期未修，正好是交易图的命门——其 `snapToPoint` **按设计每次 scrub 采样做一次 `runOnJS` 跨线程跳转**，源码注释自述「the scaleLinear functions won't work on UI thread」）。**本轮不准入**，但它是五个候选里**唯一值得设复核点**的那个（见 §9.3-5）。
- **⑤ react-native-graph** —— **判据 6 报红**（skia 未声明为 peer，零版本护栏），判据 4 报红（两年空窗后 reboot，2023–2024 backlog 无人 triage），判据 5 报红，且**能力面根本覆盖不了本仓 5 个图中的 3 个**。**不准入。**

---

## 4. 包体积与性能代价

### 4.1 包体积（Skia 官方数字）

来源：React Native Skia 官方 Bundle Size 文档 `https://shopify.github.io/react-native-skia/docs/getting-started/bundle-size/`（原文未注明测量所用 Skia 版本与日期）

| 平台 | 增量 | 原文 |
|---|---|---|
| **iOS** | **≈ 6 MB 下载体积** | 「5,8 MB after adding React Native Skia」+ JS bundle ≈ 220 KB |
| **Android（App Bundle 分发）** | **≈ 4 MB 下载体积** | `librnskia.so` arm64 「around 3,8 MB」+ JS bundle 220 KB |
| **Android（release APK，全 ABI）** | **+41.3 MB** | 「an increase of 41.3 MB after adding React Native Skia」 |
| JS bundle | +220 KB | 跨平台 |

安装页的汇总表同样给 iOS 6 MB / Android 4 MB / Web 2.9 MB（`https://shopify.github.io/react-native-skia/docs/getting-started/installation/`）。

🔴 **Android 全 ABI APK 的 +41.3 MB 对本仓有直接后果**：`build-apk` skill 走 `eas build -p android --local` 出 `.apk` 给真机侧载，那条路是 universal APK，不是 AAB —— 侧载包会实打实胖 40MB。生产走 Play AAB 才是 +4MB。

🔴 **这 6MB / 4MB 是净增，不是置换**：`react-native-svg` 删不掉。本仓非图表 SVG 消费方：
`apps/mobile/src/ui/NavIcons.tsx`、`ui/Blockie.tsx`、`screens/trade/positions/share/PositionShareCard.tsx`、`screens/prediction/ProbGauge.tsx`。

### 4.2 性能

🔴 **本节不给结论，按 SIGLA-606 的证据标准「性能类主张必须附本仓实测数字」——本仓实测归 SIGLA-609，此处只列待测项。**

待实测清单（供 SIGLA-609 采纳）：

1. `FundingRateChart` `range="1h"`（168 个 `<Circle>`）的首次挂载耗时 + 切 range 重挂耗时，iOS 与低端 Android 各一组。
2. `AccountValueRegion` `range="All"` 下 `accountValueHistory` 的实际点数分布，以及单条 `<Polyline>` 长字符串跨桥的耗时。
3. `VaultTab` 列表里 N 个 `Sparkline` 同屏的滚动 FPS（每个 sparkline = 1 `<Svg>` + 1 `<Path>` + 1 `<Polyline>` + 1 `<LinearGradient>`）。
4. 若要对比 Skia，**必须同协议同设备跑 A/B**，不接受引用任何第三方 benchmark。

已知的定性事实（非性能主张，是架构事实）：
- 轻图**全部由 React Query 轮询驱动，无 WS 高频推送**（§2.6），所以「实时高频更新下的表现」这一维在本仓轻图上**当前没有被触发的场景**。
- Skia 的优势面是「每帧重绘 + 手势联动 + shader/离屏效果」；轻图目前是「数据变了才重绘、零手势」。**优势面与需求面不重叠。**

### 4.3 手势交互能力对照（按 §2.3 的缺口盘）

| 方案 | 拖动读数 / crosshair | 缩放（pinch / brush） | 新增依赖 |
|---|---|---|---|
| ① 手搓 svg + RNGH + Reanimated 4 | 自己写：`Gesture.Pan` → worklet 里按 x 二分最近点 → `useAnimatedProps` 驱动 crosshair `<Line>`/`<Circle>` 的 `x1/cx`。**官方文档直接支持**（见 §6.3） | 自己写：`Gesture.Pinch` 改 domain → 重算点集。轻图当前无此需求 | **0** |
| ② Skia 自建 | 同上，画布换成 `<Canvas>`；几何纯函数不变（Skia `<Path path="M…">` 直接吃 SVG path 字符串） | 同上 | skia 2.2.12 |
| ③ victory-native | ⚠️ **半内置**：`useChartPressState` 给你最近点的 Reanimated SharedValue，**没有现成 `<Tooltip>`/`<Crosshair>` 组件**，十字线/读数还是自己用 Skia `<Circle>`/`<Line>` 画。支持多点触控、`simultaneousWithExternalGesture` 与父 ScrollView 共存 | ✅ 内置 `useChartTransformState`（pinch + pan，`dimensions:"x"` 锁横向、`activateAfterLongPress`、`failOffsetY` 让竖向 ScrollView 赢） | skia + victory |
| ④ wagmi-charts | ✅ **最完整**：`LineChart.CursorCrosshair` / `CursorLine` / `Tooltip` / `PriceText` / `DatetimeText` / `Dot` / `Highlight`，`CandlestickChart.Crosshair` / `Tooltip`，钩子 `useChart`/`usePrice`/`useDatetime`，`onActivated`/`onEnded` 直接挂触觉反馈 | 🔴 **无**。只有 long-press scrub，无 pinch、无横向 pan 滚动，x 轴窗口化要自己做（#196 确认） | **0 新原生依赖**（svg + reanimated + GH 都已在） |
| ⑤ react-native-graph | ⚠️ 只有 `enablePanGesture`（`panGestureDelay` 默认 **300ms**）+ 可定制 `SelectionDot` + `onPointSelected` 回调。**无十字线、无 tooltip**，读数头自己渲。且手势/标签/渐变/指示器**全部要求 `animated={true}`** | 🔴 无 | skia |

⚠️ **两条与本仓既有规则的冲突，无论选哪个库都要处理：**

1. ③④⑤ 的「内置读数」会把**金额格式化**一起接管（`PriceText` / `DatetimeText`）。本仓金额格式化统一在 `apps/mobile/src/platform/format/`，mobile `AGENTS.md` 明写「别再开第二处」。引入即开第二处真相源。
2. ③④⑤ 的读数都是**对 DTO 的展示派生**，绕开根宪法「派生归读模型」那条（公式归 `domain/calculators/`、UI 只留格式化）。手搓路径上这条是靠纯函数 math 模块守住的。

---

## 5. 测试资产存续判断（逐个）

判据：换库后该纯函数模块**还有没有调用方**。没有 = 死代码 = 测试一起删 = 负收益。

### 5.1 `apps/mobile/src/ui/areaCurveMath.ts`（12 例）

导出 `areaCurvePoints` / `pointsToPolyline` / `pointsToAreaPath` / `CurvePoint`；被 `AreaCurve`、`Sparkline`、`FundingRateChart`（复用 `pointsToPolyline` + `CurvePoint` 类型）三处消费，并从 `ui/index.ts:38-43` 公开导出。

| 方案 | 存续 | 说明 |
|---|---|---|
| ① 维持 | ✅ 100% | 不动 |
| ② Skia 自建 | ✅ 100% | `pointsToAreaPath` 产出的 SVG `d` 字符串可直接喂 Skia `<Path path={d}>`（官方：path prop「a string using the SVG Path notation」）。`pointsToPolyline` 需换成 Skia 的点集 API，1 个函数级改动 |
| ③④⑤ | 🔴 全丢 | 归一化 / pad / y 轴反转 / `range === 0` 居中 / 单点复制 / **SIGLA-559 的全平 series 规则** 全部由库内部决定，12 例连同它们守住的边界语义一起删 |

### 5.2 `apps/mobile/src/screens/chart/fundingChartGeometry.ts`（3 例）

导出 `fundingChartGeometry`，返回 `{ points, zeroY }`。`zeroY` 是本仓特有的语义——**funding 是 signed 值，零轴位置必须由 `Math.min(0,…)/Math.max(0,…)` 撑开的域算出**（`fundingChartGeometry.ts:26-34`），不是 `height/2`。

| 方案 | 存续 |
|---|---|
| ① 维持 | ✅ 100% |
| ② Skia 自建 | ✅ 100%（纯坐标，与 painter 无关） |
| ③④⑤ | 🔴 全丢。且 `zeroY` 这个语义在通用库里要靠「加一条 reference line + 自己算 domain」重新表达，大概率还是要写一个纯函数——**净结果是同样的代码 + 一个依赖** |

### 5.3 `apps/mobile/src/ui/percentSliderMath.ts`（15 例）

🔴 **票面把它列进「图表测试资产」是误挂。** 它是**下单百分比滑杆**的交互数学（`PercentSlider.tsx` / `usePercentSliderInteraction.ts` / `LeverageSheetSkeleton.tsx` 消费），与图表零关系。**任何图表选型都不影响它**，无需评估。

不过它有另一重价值——见 §6.1：它是本仓「`"worklet"` 纯函数 + RNGH + Reanimated 4 SharedValue」范式的**现成模板**。

### 5.4 `apps/mobile/src/screens/prediction/detail/probabilityCurveMath.ts`（10 例，票面遗漏）

导出 `probabilityCurvePoints` / `pointsToLinePath` / `pointsToAreaPath` / `probabilityToY` / `ProbabilityPlotBox`。它和内核 `@sigla/prediction` 的 `probabilityAxisMax` / `probabilityAxisTicks` / `probabilityTimeExtent` 咬合（`ProbabilityChart.tsx:12-17`）——轴上界的两套规则是**实测出来的 Polymarket 官方轴形态**，写在 context 内核里。

| 方案 | 存续 |
|---|---|
| ① 维持 | ✅ 100% |
| ② Skia 自建 | ✅ 100% |
| ③④⑤ | 🔴 全丢，**且额外撕开一个内核耦合面**：库自己的 y-domain 会覆盖 `probabilityAxisMax` 的裁决，等于把「官方轴形态」这条实证结论丢给第三方库的默认值。这是本盘点里换库的最高代价点 |

### 5.5 汇总

| 方案 | 保住的 vitest 用例 |
|---|---|
| ① 维持自建 | **25 / 25** |
| ② Skia 只当 painter | **25 / 25** |
| ③ victory-native | 0 / 25 |
| ④ wagmi-charts | 0 / 25 |
| ⑤ react-native-graph | 0 / 25 |

（25 = areaCurveMath 12 + fundingChartGeometry 3 + probabilityCurveMath 10；percentSliderMath 15 例不计入，见 §5.3）

---

## 6. 关键事实与引证

### 6.1 本仓已有「纯函数 math + Reanimated 4 worklet + RNGH」的成熟范式

`apps/mobile/src/ui/percentSliderMath.ts` 的三个导出全部带 `"worklet"` 指令（`:13,:23,:48`），`apps/mobile/src/ui/usePercentSliderInteraction.ts:1-60` 用 `Gesture.Pan()` + `useSharedValue` + `scheduleOnUI`（`react-native-worklets`）在 UI 线程驱动几何，JS 线程只在手势结束时收结果。

⇒ 给轻图补 crosshair 读数**不需要新范式、不需要新依赖**，照抄这一套即可：纯函数 `nearestPointAtX(points, x)` 标 `"worklet"` + vitest，组件侧 `Gesture.Pan` + `useAnimatedProps`。**测试资产不减反增。**

### 6.2 Expo SDK 54 版本矩阵（判据 6 的锚）

- `https://raw.githubusercontent.com/expo/expo/sdk-54/packages/expo/bundledNativeModules.json` —— pin 原文见 §3.0。
- `https://docs.expo.dev/versions/v54.0.0/sdk/skia/` —— Skia 在 Expo SDK 三方库参考内，平台行「Android, iOS, tvOS, Web, Included in Expo Go」，装法 `npx expo install @shopify/react-native-skia`。
- `https://docs.expo.dev/versions/latest/sdk/svg/` —— `react-native-svg` 同样在 Expo 三方库参考内，平台行「Android, iOS, macOS, tvOS, Web, Included in Expo Go」。

### 6.3 Reanimated 4 官方支持驱动 react-native-svg

`https://docs.swmansion.com/react-native-reanimated/docs/guides/animating-svg/`（文档版本标注 4.x）：

> 「Reanimated can animate react-native-svg components - both their geometry (cx, r, d, points, ...) and their appearance (fill, stroke, opacity, ...)」
> 「SVG components aren't built into Reanimated, so wrap the ones you animate with createAnimatedComponent.」

⚠️ 同页注明：SVG 的 CSS 动画自 4.4 起默认开启但仍属 experimental；渐变动画仅原生端支持（web 不支持）。本仓 mobile 只跑原生端，不受影响。

### 6.4 react-native-svg 维护与 New Arch

- npm registry：latest `15.15.5` @ 2026-05-11；本仓用 `15.12.1` @ 2025-07-31（= SDK 54 pin）。
- GitHub README（`https://github.com/software-mansion/react-native-svg`）：「Fabric is React Native's new rendering system. As of version `13.0.0` of this project, Fabric is supported only for react-native 0.69.0+」。
- reactnative.directory API：`newArchitecture: true`、`expoGo: true`、pushedAt `2026-08-20`、8001★、157 open issues。

### 6.5 Skia 的 SDK 54 版本天花板（本次最关键的版本发现）

npm registry `@shopify/react-native-skia` 逐版 `peerDependencies`：

| 版本 | 发布 | peerDependencies |
|---|---|---|
| `2.2.12`（**SDK 54 pin**） | 2025-09-09 | `react>=19.0`, `react-native>=0.78`, `react-native-reanimated>=3.19.1` |
| `2.6.0` | 2026-04-02 | 同上 |
| `2.9.0` | 2026-07-16 | 同上 |
| **`2.10.0`** | 2026-07-23 | 加入 **`react-native-worklets>=0.7.0`** + `react-native-reanimated>=4.0.0` |
| `2.11.2`（latest） | 2026-09-01 | 同 2.10.0 |

⇒ 本仓 worklets 被 SDK 54 钉在 `0.5.1`，**skia 天花板是 `2.9.x`**，Expo 认可的是 `2.2.12`。

🔴 **这道墙是静默的，不是安装期报错。** skia `2.11.2` 的这些 peer 全部标了 `peerDependenciesMeta.optional: true` → **pnpm 不会报错**。真正的失败点在 shipped 源码 `lib/commonjs/skia/SkiaWorkletSerialization.js`：

```js
const worklets = require("react-native-worklets");
if (typeof worklets.registerCustomSerializable === "function") { /* … */ }
else {
  console.error("React Native Skia requires react-native-worklets >= 0.7.0 "
    + "(registerCustomSerializable) to use Skia objects inside worklets. …");
}
```

⇒ worklets 0.5.1 下**不崩、只打一条 `console.error`，然后 Skia 对象（SkPath、matrix）在 worklet 里静默不可用 / 无法存进 SharedValue**。而那正是所有 Skia 图表手势联动走的路。成因：skia `2.10.0` 的「migrate from host objects to native states」（PR #3964）把 Skia 对象从 JSI HostObject 改成 NativeState，不再免费按引用穿越，必须显式注册序列化器。

**Expo SDK pin 轨迹**（同源 `bundledNativeModules.json`，各 SDK 分支）：

| SDK | skia | reanimated | worklets | gesture-handler |
|---|---|---|---|---|
| **54（本仓）** | **2.2.12** | ~4.1.1 | **0.5.1** | ~2.28.0 |
| 55 | 2.4.18 | 4.2.1 | 0.7.4 | ~2.30.0 |
| 56 | 2.6.2 | 4.3.1 | 0.8.3 | ~2.31.1 |
| 57 | 2.6.2 | 4.5.1 | 0.10.1 | ~2.32.0 |

⇒ **`victory-native@42` 的 skia ≥2.6.0 门槛，要到 Expo SDK 56 才第一次被官方 pin 满足。**

⚠️ **node_modules / CI 足迹**（无官方文档，从 npm dist 元数据量出，标注为非文档数字）：skia `2.2.12` 解包 **441.9 MB / 4579 文件**；`2.11.2` 本体 10.2 MB 但拖 `react-native-skia-android@152`（224.3 MB）+ `react-native-skia-apple-ios@152`（218.1 MB）+ tvos + macos ≈ **600 MB+**。pnpm content-addressed store 跨 workspace 去重，但 EAS 冷装与 CI 缓存会实打实感受到。

### 6.6 victory-native 与 SDK 54 的硬冲突

npm registry `victory-native` 逐版 `peerDependencies`：

| 版本 | 发布 | `@shopify/react-native-skia` peer |
|---|---|---|
| `41.26.0` | 2026-06-09 | `>=1.2.3 <3.0.0` ✅ 容得下 2.2.12 |
| `42.0.0` | 2026-08-25 | **`>=2.6.0 <3.0.0`** 🔴 |
| `42.0.1`（latest） | 2026-08-31 | **`>=2.6.0 <3.0.0`** 🔴 |

🔴 **这个范围不是包装说明，是真会炸**（在 shipped 代码里核过）：
- `victory-native@42.0.1/dist/cartesian/hooks/useLinePath.js` 调 **`Skia.PathBuilder`** —— 该 API 由 skia `2.6.0`（2026-04-02）引入。
- `victory-native@41.26.0/dist/cartesian/hooks/useLinePath.js` 只调 `Skia.Path`。
⇒ v42 跑在 skia 2.2.12 上直接 `Skia.PathBuilder is undefined` throw。v42.0.0 release note 自述迁到 immutable `PathBuilder` API、并把 reanimated 下限提到「align with Skia 2.6」。

🔴 **踩坑路径尤其滑**：`victory-native` **不在** Expo 任何 SDK 的 `bundledNativeModules.json` 里（纯 JS 包本来就不在），所以 `npx expo install victory-native` **解析不到 pin，直接落到 npm latest = 42.0.1 = 那个会炸的版本**。而它的 peer **没有** `peerDependenciesMeta`，所以 pnpm 会真的报 peer 冲突——这算不幸中的万幸（至少不是静默）。

⚠️ **官方文档已对 Reanimated 4 过期**：[nearform.com/open-source/victory-native/docs/getting-started](https://nearform.com/open-source/victory-native/docs/getting-started/) 仍教在 `babel.config.js` 加 `"react-native-reanimated/plugin"`（Rea4 是 `react-native-worklets/plugin`，且 Expo 下 `babel-preset-expo` 自动处理），文档开头仍写「React Native Reanimated (v3)」。全文**无 Expo 章节、无版本对照表**。

⚠️ dist-tag 另有 `legacy: 37.3.6`（旧的非 Skia API），是常见误装陷阱。

**维护信号**：reactnative.directory `expoGo: true`、pushedAt `2026-08-31`、1221★、**83 open issues** / 4 open PR、397 commits、无 `newArchitecture` flag（纯 JS）。README 称「Nearform is actively working on this project」。但节奏断续（`41.20.1` 2025-09-08 → `41.20.2` 2025-11-05 → `41.20.3` **2026-05-11**），且 open issue 里有几条**正好压在我们唯一想要的能力上**：
- [#644](https://github.com/FormidableLabs/victory-native-xl/issues) 「CartesianChart touch/tooltips pick wrong point when xScale range starts negative」——2025-12-04 开至今
- #637「`useChartPressState` doesn't work well when having close points」
- #630「Memory leak」——2025-09-10 开至今
- #631 自 2025-09-25 起**零 maintainer 回应**

### 6.7 wagmi-charts：Reanimated 4 兼容性**已在 shipped 代码里核实为通过**（修正初判）

`react-native-wagmi-charts` latest `3.0.1` @ 2026-09-04（major `3.0.0` @ 2026-08-28）。周下载 24,625。

`peerDependencies` 逐字：
```json
{"react":"*","react-native":"*","react-native-gesture-handler":"*",
 "react-native-reanimated":"*","react-native-svg":"*"}
```
全 `*` = 零机器约束。所以结论必须从代码取，以下全部来自解包后的 `3.0.1` tarball：

- **`useAnimatedGestureHandler` 零出现**（2.10.0 里也零——它在 Rea4 之前就已经用现代 Gesture API 了）。⚠️ 这条很关键：`useAnimatedGestureHandler` 在 Reanimated 4.1.1 的 `index.d.ts` 里**确已移除**（核过），是本轮最锋利的一条 trip-wire，wagmi 干净通过。
- 手势用 GH v2：`Gesture.LongPress().minDuration().maxDistance().shouldCancelWhenOutside().onStart().onTouchesMove().onEnd()` + `GestureDetector`（`src/charts/line/Cursor.tsx`、`src/charts/candle/Crosshair.tsx`），这些 builder 方法在 `react-native-gesture-handler@2.28.0` 的 typedef 里全在。
- 用到的 Reanimated 符号（`useSharedValue/useDerivedValue/useAnimatedProps/useAnimatedReaction/interpolate/Extrapolation/withTiming/runOnJS` + 类型）在 `4.1.1` 全在。
- 它**从不直接 import `react-native-worklets`**，只用 `'worklet'` 指令 ⇒ 与 worklets 0.5.1 无直接耦合，只需满足 Reanimated 4.1.1 自己的 `react-native-worklets: ">=0.5.0"`。✅
- 传递依赖 `react-native-redash@18.1.5` 同样核过：只 import `useSharedValue/useDerivedValue/useAnimatedStyle/interpolate/interpolateColor/withTiming/withSpring/Extrapolation` + 类型，**无一个是 Rea4 移除的 API**。（初判里「redash 是最大未验证面」的怀疑，经核实**不成立**，此处更正。）
- README 已有明确双轨安装说明：「If you use Reanimated 4, also install a compatible version of `react-native-worklets` … Reanimated 3 users should not install `react-native-worklets` separately.」

**剩余真风险（不是兼容性，是别的）：**
- **开发矩阵漂移**：上游 `3.0.x` 的 devDeps 是 RN 0.86.2 / Rea 4.5.1 / worklets 0.10.1 / GH ~2.32.0 / svg 15.15.4，example app 钉 `expo 57.0.12`。**没有人在 SDK 54 的 pin 上测过 3.0.1**——真要引，这份验证是本仓自己出。
- **未收录 reactnative.directory**（`?search=wagmi-charts` → `{"libraries":[],"total":0}`），也不在其源数据集 `react-native-libraries.json` 里。判据 1 因此**没有任何第三方 New Arch 背书**，只有「发布包零原生代码」这一条推断。
- Issue #185「Support for new React Native architecture」显示 **2026-09-03 关闭**，但它落在同期一批（#158/#155/#133/#122/#87）以 "Not planned" 批量关闭的清扫里，**关闭理由未能取证**。按未解决处理。
- 长期未修且正压在交易图命门上：**#209「Severe performance issues with larger data sets」（2025-07-09 开）**、**#187「LineChart Memory Leak」（2024-11-08 开）**。
- 设计层面的性能税：`snapToPoint` **每次 scrub 采样做一次 `runOnJS` 跨线程跳转**，源码注释自述「We have to run this on the JS thread unfortunately as the scaleLinear functions won't work on UI thread」（`Cursor.tsx`）。对照本仓 `usePercentSliderInteraction` 的做法——几何全留 UI 线程 worklet，只在手势结束回 JS 一次——**wagmi 的交互模型比本仓现有范式更贵**。
- 维护本身健康：最后 commit 2026-09-07，714★，12 个真 open issue，MIT，未归档。

### 6.7a react-native-graph：skia peer 未声明 + 两年空窗

latest `1.4.0` @ 2026-08-24（另有 `1.4.0-alpha.0` @ 2026-09-02 在 `alpha` tag）。周下载 67,931。

`peerDependencies` 逐字：`{"react":"*","react-native":"*","react-native-reanimated":"*"}`，`dependencies` **为空**。

- 🔴 **`@shopify/react-native-skia` 完全不在 peer 里**，而 `src/` 11 个文件中有 5 个 import 它。pnpm 不会警告；strict hoisting 的 monorepo 里必须自己把 skia 加进 app 的 dependencies，否则运行时 resolve 不到。（`1.2.0`/`1.3.0` 曾声明 `react-native-worklets: "*"`，`1.4.0` 由 PR #130「fix: remove worklets peer dependency」于 2026-08-24 移除——理由是它只 import Reanimated 的 API。这条**对本仓有利**，正是 worklets 0.5.1 能干净装上的原因。）
- 唯一的硬版本表述在 v1.2.0 release note：「This version requires @shopify/react-native-skia > 1.2.4」。SDK 54 的 2.2.12 满足。
- Reanimated 4 兼容性同样核过：`useAnimatedGestureHandler` 零出现；`usePanGesture.ts` 用 GH v2 `Gesture.Pan().enabled().activateAfterLongPress()…`；所用 Reanimated 与 Skia 符号在 4.1.1 / 2.2.12 上全部 resolve。
- 🔴 **维护史形状**：`1.1.0`(2024-03-12) → `1.2.0`(2026-04-15) 是**两年空窗**，2026-04 才以「React-native-graphs reboot」（PR #124）重启。当前 open backlog 被 2023–2024 无人 triage 的条目占据（#85–#112）。open 数三源不一：GitHub API 47（含 PR）/ directory 29 / 渲染页 12。
- ⚠️ **README 与发布包不一致**：`main` 的 README 讲 `react-native-tgfx` 备用渲染后端（`EXPO_PUBLIC_RN_GRAPH_BACKEND=tgfx`），**该代码不在 published 1.4.0 里**，只在 `1.4.0-alpha.0`。照 README 评估会评到 alpha。
- 能力面：**只有单线曲线图**。`enablePanGesture`（`panGestureDelay` 默认 300ms）+ `SelectionDot` + `onPointSelected`，**无十字线、无 tooltip、无 zoom、无横向 pan**；且手势/轴标签/渐变/指示器**都要求 `animated={true}`**。覆盖不了本仓的 funding 双系列、概率多线、ProbGauge。

### 6.7b 一条方法论更正（影响判据 6 的读法）

⚠️ **Expo 没有「SDK 54 三方库兼容清单」这种东西。** `bundledNativeModules.json` 只覆盖 Expo 自己 vendored 的原生模块。因此：
- 对 `react-native-svg` / `@shopify/react-native-skia` 这类**被 pin 的原生库**，判据 6 是**强证据**（pin 值即矩阵）。
- 对 `victory-native` / `wagmi-charts` / `react-native-graph` 这类**纯 JS 库**，「不在清单里」**本身不是负面证据**——它们本来就不该在。判据 6 对它们的真实含义是：**其 peer / 实际 import 能否对上那几个被 pin 死的原生包**。本文 §3.1 第 6 行即按这个口径判的。

（同源引证：[expo.dev/changelog/sdk-54](https://expo.dev/changelog/sdk-54) 确认 SDK 54 = 「React Native 0.81 with React 19.1」、「Reanimated v4 introduces `react-native-worklets` and only supports the New Architecture」，且 SDK 54 是最后一个支持 Legacy Architecture 的版本。）

### 6.8 Skia 吃 SVG path 字符串（测试资产存续的技术依据）

`https://shopify.github.io/react-native-skia/docs/shapes/path/`：`<Path>` 的 `path` prop 接受「a string using the SVG Path notation」或 `Skia.PathBuilder` 对象。
⇒ `pointsToAreaPath` / `pointsToLinePath` 现有产出**无需改造**即可喂给 Skia。这是 §5「Skia 保住 25/25 测试」的依据。

### 6.9 本仓 chart 相关 git 实证

见 §2.2 的 commit 表（`e73382489` / `1e0f1dab5` / `fc6ec867a` / `53cdcfcef` / `e924a6b1c` / `9b684b60d` / `103d77925` / `f7e6aae91` / `88aabbd36`）。

---

## 7. 与 SIGLA-616（K 线宿主）共不共底座——技术可能性分析

**（只给可能性，不裁决；裁决归 SIGLA-617）**

### 7.1 现状：两套栈在技术上零重叠

K 线宿主 = TradingView charting-library，以 `file://` 跑在 `react-native-webview` 里：
- `apps/mobile/src/screens/chart/kline/KlineChartHost.tsx:3` —— `import { WebView } from "react-native-webview"`
- `apps/mobile/src/screens/chart/kline/chartLibrary.ts:1-30` —— 打包的 CL zip 首启解压进 app 沙箱（`ASSET_VERSION = "v27.004"`），WebView 以 `file://` 加载
- 三条 JS 桥：`candleBridgeProtocol` / `drawing-bridge/` / `study-bridge/` + `chartHostProtocol` + `nativeCandleBridge`

两者共享的只有「图表」这个词。**渲染栈、数据通道、交互模型、license 归属全部不同。**

### 7.2 三条理论上的「共底座」路径

| 路径 | 技术可行性 | 阻塞点 |
|---|---|---|
| **A. 轻图搬进 WebView** | 🔴 不可行 | ADR-0040 已否（桥接开销、与原生滚动/主题割裂）。更硬的一条：vault 列表每行一个 sparkline，等于每行开一个 WebView 实例——列表滚动直接崩。**不必重开。** |
| **B. K 线换原生 Skia，轻图也用 Skia → 一套 Skia 底座** | ⚠️ 技术上可能，但归 SIGLA-616 | 最难覆盖的是 TradingView 的 **indicator 目录**（`chartStudyCatalog.ts`）与 **drawing 工具**（`drawing-bridge/`）——SIGLA-616 自己也把这两条标为「最可能覆盖不了」。此外 TradingView CL 的 license 边界也是 SIGLA-616 的题。**只有 B 成立时「共底座」才有实质意义。**<br><br>📌 **给 SIGLA-616 的线索**：`victory-native@42.0.1` 的 `dist/index.js` 确实导出 `Candlestick` / `useCandlestickPaths` / `getCandlestickGeometry`；`react-native-wagmi-charts` 也有完整的 `CandlestickChart` + `Crosshair` + `Tooltip`。但两者都**没有 indicator 引擎、没有 drawing 工具、没有 x 轴窗口化**（wagmi 的 #196 明确确认无 candle x-domain）——即「有 K 线形状」离「覆盖 TradingView 能力面」还差最难的两截。 |
| **C. 各留各的（现状）** | ✅ | svg（轻图 + 图标 + Blockie + 分享卡）+ WebView（K 线）= **两套**。svg 本来就删不掉，所以这是本仓能达到的最少栈数。 |

### 7.3 给 SIGLA-617 的碎片化账（本票只摆事实）

- `react-native-svg` **在任何方案下都不可移除**：`ui/NavIcons.tsx` / `ui/Blockie.tsx` / `screens/trade/positions/share/PositionShareCard.tsx` / `screens/prediction/ProbGauge.tsx` 四处非图表消费方。
- ⇒ 组合矩阵：

| 轻图 | K 线 | 本仓图形栈数 |
|---|---|---|
| svg（现状） | WebView（现状） | **2**（svg + WebView） |
| **Skia** | WebView | **3**（svg + Skia + WebView）🔴 |
| Skia | **Skia 原生** | 2（svg + Skia）—— 但需 SIGLA-616 先证明能覆盖 indicator + drawing |
| svg | Skia 原生 | 3（svg + Skia + …）—— 无意义组合 |

- 结论性观察（供 SIGLA-617 表态）：**「轻图换 Skia + K 线留 WebView」是三套栈里唯一没有对应收益的组合**——它付出第三套栈的代价，却不换来任何轻图侧的已证实需求（§2.6）。如果将来 SIGLA-616 裁决 K 线换原生 Skia，届时轻图**顺势**并进 Skia 是自然的（栈数从 3 回落到 2），那才是重开本票的时点。

---

## 8. 风险与未知

| # | 风险 / 未知 | 严重度 | 处置 |
|---|---|---|---|
| R1 | `FundingRateChart` `range="1h"` 的 168 个 `<Circle>` 在低端 Android 上的实际开销**未测** | 中 | 🔴 待实测（SIGLA-609）。报红的第一修法是合并成单 `<Path>`，不是换库（§2.4） |
| R2 | `AccountValueRegion` `range="All"` 的 `accountValueHistory` 实际点数分布未知，无降采样守卫 | 低 | 🔴 待实测（SIGLA-609）。单 `<Polyline>` 节点，大概率无害 |
| R3 | Skia 官方 bundle-size 文档**未注明测量所用版本与日期** | 低 | 引用时标注为「官方数字但无版本标注」。若 SIGLA-617 要精确账，需本仓 A/B 实测 |
| R4 | Expo SDK 升级后 skia 的 worklets ≥0.7.0 天花板何时解除，未知 | 低 | 仅在选 ② 时相关。现状不选 Skia ⇒ 不受影响 |
| R5 | 补 crosshair 的**命中测试精度**在多线概率图（§2.1 #4）上更难（要选中哪条线） | 中 | 实现票里单独设计；web 侧 visx 版本的做法（`.scratch/prediction-probability-chart/PRD.md:116` 明写用 curveLinear + 取最近采样点，不做弧长二分）可直接移植 |
| R6 | 本票**未做任何本仓 runtime 实测**（按约定归 SIGLA-609） | — | 所有性能表述均标「待实测」，无一条引用第三方 benchmark |
| R7 | `ProbabilityChart` / `ProbGauge` 票面未列，若 SIGLA-617 只按票面 3 个图算迁移成本会低估 | 中 | 已在 §2.1 补全，迁移成本按 **5 个图 / 25 条用例** 计 |
| R8 | **五个候选里只有 `react-native-svg` 有一手 New Arch 声明。** Skia 官方 docs + README 全文不提 Fabric/New Arch；③④⑤ 是纯 JS 无从声明 | 低 | 判据 1 对 ②③④⑤ 只能按「二手 + 推断」计。写进 ADR 时不要把 RN Directory 的 flag 当成 vendor 声明 |
| R9 | 本次 GitHub REST 未鉴权、跑满 60/hr 限额，**open issue 精确数与 last-commit SHA 未能一手核实**；issue 结论取自 GitHub 渲染页与 reactnative.directory 缓存 | 低 | 所有 issue 编号与日期已逐条列出可复核。三源计数不一致处（如 react-native-graph 47/29/12）已标明 |
| R10 | wagmi-charts `3.0.1` 的 SDK 54 兼容性是**代码级推断**（符号逐个核过），不是上游实测——上游只在 RN 0.86 / Expo 57 上测 | 中 | 仅在 §9.3-5 触发复核时相关。真要引必须先在本仓起 spike 实跑 |

---

## 9. 建议

### 9.1 主结论（给 SIGLA-617）

**轻图维持自建 `react-native-svg` + 纯函数几何 + vitest。ADR-0040 的决策本体不 supersede，但要改写「理由」与「反转触发条件」。**

ADR-0040 原文的理由是「形状简单、无坐标轴/无手势/无 tooltip」，那是**能力现状**的描述；本次复核给出的理由应该换成**可证伪的三条**：

1. 换库的**已证实收益为零**（§2.6：无性能痛点、无维护痛点、无高频实时场景）；唯一缺口（crosshair）的最短路径是零依赖的既有范式（§6.1 + §6.3）。
2. 换库的**已证实代价明确**：25 条 vitest 用例全丢（§5）+ 第三套图形栈（§7.3）+ iOS 6MB / Android 4MB（§4.1）。
3. 版本矩阵**当下就不支持**：victory-native latest 与 SDK 54 的 skia pin 直接冲突（§6.6）。

### 9.2 建议切的实现票（不在本票做）

| 优先级 | 内容 | 依据 |
|---|---|---|
| P1 | `FundingRateChart` 的 168 个 `<Circle>` 合并为单 `<Path>`（几何归 `fundingChartGeometry`，加 vitest） | §2.4。**等 SIGLA-609 实测报红再切**，不预防性优化 |
| P2 | 轻图 crosshair 读数原语：`Gesture.Pan` + `nearestPointAtX`（`"worklet"` 纯函数 + vitest），先落在 `ProbabilityChart`（有设计稿背书），再考虑推广 | §2.3 + §6.1 + §6.3。读数格式化必须走 `platform/format/`，不新开真相源 |
| P3 | `FundingRateChart` 固定 `CHART_WIDTH = 320` 改 onLayout 自适应（照 `AreaCurve`） | §2.5。一行级 |

### 9.3 复核触发条件（写进 ADR）

任一成立即重开本票：

1. SIGLA-616 裁决 **K 线换原生 Skia** —— 届时轻图并进 Skia 使栈数从 3 回落到 2，性价比翻转（§7.3）。
2. SIGLA-609 实测显示 svg 轻图在低端 Android 掉帧，且 §9.2-P1 的单 `<Path>` 修法无法解决。
3. 轻图需求长出**通用图表语法面**（坐标轴自动刻度 / 图例 / 多 y 轴 / brush 选区 / 堆叠）—— 那是 victory-native 的战场，不是 Skia 裸画布的。
4. Expo SDK 升级把 skia pin 推到 ≥2.6.0（**按 pin 轨迹是 SDK 56**，§6.5）**且**本仓因别的原因已经装了 Skia —— 届时 victory-native 的判据 6 红灯消失，可重评。
5. **`react-native-wagmi-charts` 专项复核点**：若 ① `3.x` 满 6 个月且 #209（大数据集性能）与 #187（内存泄漏）其一有进展，② 它进了 reactnative.directory 并标出 New Arch，③ §9.2-P2 的自建 crosshair 实际成本超出预期 —— 三条同时成立再重评。它是五个候选里唯一「零新增原生依赖」的，值得单独盯着，而不是和 ③⑤ 一起打包否掉。
