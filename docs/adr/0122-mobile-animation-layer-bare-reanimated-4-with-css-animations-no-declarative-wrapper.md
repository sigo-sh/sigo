---
status: accepted
date: 2026-09-11
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0246-motion-tokens-seam-probe-and-reduced-motion-rules
codified_in: []
---

# 移动端动画层：维持裸 Reanimated 4，显式采纳 CSS animations 作第一方声明式层，不引 Moti / Legend-Motion

## Status

accepted（2026-09-11，wayfinder map [SIGLA-606](https://linear.app/forsigner/issue/SIGLA-606) 的决策票 [SIGLA-640](https://linear.app/forsigner/issue/SIGLA-640) grilling 产出）。

事实底座 = SIGLA-640 的 spike FINDINGS（[`docs/spikes/mobile-rn-libs/animation-layer-FINDINGS.md`](../spikes/mobile-rn-libs/animation-layer-FINDINGS.md)，对两个候选的源码、npm metadata、GitHub 状态与 Reanimated 4 官方文档逐条实证）。

与 [ADR-0121](./0121-mobile-component-layer-rn-primitives-as-behavior-source-no-rnr-registry.md) 是**互补关系**，不 supersede 任何 ADR：0121 裁组件层、本 ADR 裁动画层。0121 决策 3「自建 25 原语一个不动」把本题的缺口形状定死了——不抄 RNR registry ⇒ 不会有它那套 `FadeIn` / `FadeOut` / `ReduceMotion` 的现成用法进来 ⇒ **动画一律是本仓自己写的**。

## 背景

[ADR-0121](./0121-mobile-component-layer-rn-primitives-as-behavior-source-no-rnr-registry.md) 落地后，「动画层」从 SIGLA-606 map 的 fog 毕业成决策票：既然组件层不吃任何预制视觉资产，那本仓每一个动画都要自己写，问题就收敛成一句——**自己写的时候，Reanimated 4 原语够不够，要不要在它上面再套一层声明式 API。**

候选是两个运行时包（不是 copy-paste registry，故 ADR-0035 决策 3 的原判据与 ADR-0121 决策 1 的新问法「它把什么带进这个仓」**双双直接适用**）：`moti@0.30.0`、`@legendapp/motion@2.5.3`。

裁之前先要把一件事量化，因为它是「引库」唯一可能的实质理由：**仓内到底有多少值得抽象的动画样板。**

## 决策

### 决策 1：不引任何声明式动画包装库

两个候选都**过不了准入六判据**（SIGLA-606「全过才准入」）。

#### `moti` —— 判据④ 硬否决

| 判据 | 结论 | 证据 |
| -- | -- | -- |
| ① New Architecture | 无本包层面声明，由 peer 传递；peer 写的是 `react-native-reanimated: "*"`，**不构成任何版本闸** | `moti@0.30.0` `package.json` |
| ② config plugin / 纯 JS | ✅ 纯 JS | 无 `plugin`、无原生目录 |
| ③ 双端对等 | ✅ | 唯一分叉是 native vs web，iOS/Android 共用 |
| ④ **近 12 个月有维护活动** | 🔴 **不过** | GitHub `pushed_at = 2025-03-11`（**18 个月**零推送）；npm latest `0.30.0` 发于 `2025-01-29`（**19.5 个月**零发版）；`commits?since=2025-09-11` = **0**；维护者对核心阻塞 issue #391 的唯一回复停在 `2025-11-05`，此后无动作 |
| ⑤ 可退出 | 可估 | 替换成本 ≈ 决策 2 表格里的调用点量级 |
| ⑥ Expo 矩阵（[SIGLA-620](https://linear.app/forsigner/issue/SIGLA-620) 三态） | ③态 | `bundledNativeModules.json` `NOT LISTED`（纯 JS，该清单只收 Expo vendored 的原生模块） |

🔒 **判据④ 在本 map 内是硬否决，不豁免。** 本 map 已三次拿它当出局理由：Flashlight（`@perf-profiler/*` 26 个月零更新，SIGLA-609）· `tailwindcss-animate`（2023-08-28 停更，SIGLA-613）· `@stacklatte/chart-core`（周下载 8 / 单人维护，SIGLA-615）。moti 与前者**同型**——零 commit + 零发版 + 维护者对核心阻塞失联。

⚠️ 与之对照，本 map 里的「判据④仍黄」（Skia，SIGLA-615）是**另一种形态**：上游持续发版、只是单个 issue（#644）压在想要的能力上，故写成 ADR 的复核条件而非出局。moti 不适用这条通道。

**第二条独立否决理由（与 Reanimated 无关）**：`moti` 把 `framer-motion@^6.5.1` 列为 **`dependencies`**（不是 peer、不是 optional），而 `framer-motion@6.5.1` 的 peer 是 `react: ">=16.8 || ^17.0.0 || ^18.0.0"` + `react-dom`（**非 optional**）——本仓 React `19.2.3` 落在范围外。且它**必进 RN bundle**：`src/core/index.ts:2` 从 framer-motion 直接 re-export `AnimatePresence`，`src/core/motify.tsx:1` 模块级 import `usePresence` / `PresenceContext`。上游自己在未合并的 PR #396 正文里承认这条：「framer-motion v6 crashes at runtime with React 19 (#383)」。

🔴 **本仓对 moti 的兼容性结论全部来自 metadata 与源码，不是实测**——见「Consequences」的未验证条目。**否决理由只用判据④ + peer 越界这两条可从 metadata 直接举证的事实，不建立在「会崩」上。**

#### `@legendapp/motion` —— 判据① 无法举证 + 引擎与本仓护栏反向

| 判据 | 结论 | 证据 |
| -- | -- | -- |
| ① New Architecture | 🔴 **官方零声明** | README / 官方 docs / CHANGELOG 对 New Architecture / Fabric 零提及；GitHub 搜 `new architecture OR fabric OR reanimated in:title,body` → `total_count = 0`。源码侧只能确认它不用 `setNativeProps` / `findNodeHandle` / `UIManager` / `requireNativeComponent`（**必要条件，不是充分条件**） |
| ② config plugin / 纯 JS | ✅ 纯 JS | 无原生目录、无 plugin |
| ③ 双端对等 | ✅ | 无 `.ios.` / `.android.` 分叉 |
| ④ 维护活跃 | 🟠 勉强过（边界值） | `pushed_at = 2025-10-17`（约 **10.8 个月**）；`since=2025-09-11` 的 21 个 commit 全部落在 2025-10-16/17 那一波，此后近 11 个月零 commit |
| ⑤ 可退出 | 可估 | API 面窄，无 worklet 概念 |
| ⑥ Expo 矩阵 | ③态 | `NOT LISTED` |

判据⑥落③态 ⇒ 举证责任转到 ①②④，而 **① 拿不出任何官方举证**，④ 是边界值 —— 独立举证不成立。

**另两条与本仓直接冲突的事实**：

1. 🔴 **它根本不跑在 Reanimated 上，跑 RN 内置 `Animated`**（`src/AnimatedComponents.ts` 全量 `createMotionComponent(Animated.View|Text|FlatList|Image|ScrollView|SectionList)`，全包 grep `reanimated` **0 命中**）。`createMotionComponent.tsx:195` 的 `useNativeDriver` 是逐次计算的：**只有当所有动画 key 都落在 transform / opacity 时才为 true**，否则整条动画回落 JS 线程。这与本仓 `react-doctor/rn-prefer-reanimated` 规则的方向（「让动画跑 UI 线程而不是 JS 线程」）相反。
2. 🔴 **reduce-motion 零支持**（`src/` grep `reducemotion` / `reduce` / `accessibilityinfo` **0 命中**；README「Highlights」9 条无 a11y 项）。这直接打掉了本题唯一可能命中的 ADR-0121 决策 2 判据②（见决策 4）。

#### 维持裸 `react-native-reanimated` —— 六判据全过，判据⑥①态

`compatibility.json` 的 `fabric["4.5.x"]` = RN `0.83`–`0.86` × worklets `0.10.x`；本仓 RN `0.86.3` / reanimated `~4.5.1` / worklets `0.10.1` ⇒ **落在官方声明矩阵正中**，且 `bundledNativeModules.json` 收录并版本对齐（判据⑥①态，无需额外举证）。Reanimated 4「supports only the New Architecture」，与本仓 New Arch 已开正好同向。

### 决策 2：不引的实质理由是「没有值得抽象的重复」，不是「习惯了」

引一层声明式 API 的唯一正当理由是消掉重复样板。**实测量级不支持这个理由**（全仓，排除 node_modules）：

| 可能重复的东西 | 实测 | 明细 |
| -- | -- | -- |
| `withTiming` 调用点 | **2** | `useLineTabsIndicator.ts:82` · `Coin.tsx:84` |
| `withSpring` / `withDecay` / `withRepeat` / `withSequence` / `withDelay` | **0 / 0 / 0 / 0 / 0** | ⇒ 不存在「每处都手搓 spring config」这回事 |
| `useAnimatedStyle` 调用点 | **6** | `PercentSlider.tsx:38,64,65` · `useLineTabsIndicator.ts:60` · `SwipeTabs.tsx:76` · `Coin.tsx:63` |
| entering / exiting builder | **1 文件 / 4 个** | 全在 `PositionTpslSheetView.tsx:478-489` ⇒ 不构成「每处都手写 enter/exit」 |
| `Easing` / RN `LayoutAnimation` / NativeWind `animate-*` | **0 / 0 / 0** | 全仓零使用 |

且仓内 8 个用 Reanimated 的生产文件里，**多数根本不是动画**：`usePercentSliderInteraction` 是手势跟随（零 `withTiming`）、`SwipeTabs` 的位移是 `react-native-pager-view` 的原生动画（Reanimated 只读分数位 + 插值页高）、`sheetHost.tsx`（242 行）**零 reanimated import**（开合 100% 是 `@gorhom/bottom-sheet` 内置行为）。声明式包装库对这三类**一格都吃不到**。

🟠 **仓内唯一达到「重复」量级的东西在测试侧，且与本裁决正交**：7 个测试文件各手抄一份 `vi.mock("react-native-reanimated")`（`SwipeTabs` / `PercentSlider` / `LineTabs` / `TradeMarketTypeTabs` / `SpotChartSurface` / `ChartBottomTabs` / `MarketsScreen.integration`），`tooling/` 下无共享 reanimated test-kit。**换成任何候选库这 7 份都还在**（且 moti 的 mock 还要连带 framer-motion 的 `usePresence` / `PresenceContext`）⇒ 它不是引库理由，是一张独立的 test-kit 票。

### 决策 3：显式采纳 Reanimated 4 CSS animations 作为第一方声明式层（本 ADR 的正面产出）

**这条不是「维持现状」**：本仓今天 CSS animations 用量 **0**、`Easing` **0**、共享 timing token 模块 **0**。「不引库」如果只停在否定，下一个人做「pulse 徽章」仍会手搓 `useSharedValue` + `withRepeat`，半年后又有人重提引 moti。故把范式写死（与 [ADR-0120](./0120-mobile-chart-two-axes-handrolled-svg-and-webview-tradingview.md) 决策 2 对 crosshair 写死范式同构）。

SWM 官方对 4.x 的定位原话：CSS-based API 要吃掉的正是「even a simple animation would require a shared value and an animated style worklet」这类场景，「They're the recommended starting point for most animation needs」；同时划死边界：「**Using worklets and shared values is still the recommended approach when it comes to more complex scenarios**」。

🔒 **本仓动画范式（按场景三分）**：

| 场景 | 范式 | 🔴 禁 |
| -- | -- | -- |
| 挂载即播 / 循环（spinner、pulse、attention） | CSS animations：`animationName`（keyframes 对象）+ `animationIterationCount: 'infinite'` | 手搓 `useSharedValue` + `withRepeat` |
| state A→B 过渡 | CSS transitions：`transitionProperty` + `transitionDuration` | 为此新开 shared value |
| mount / unmount | entering-exiting builder，**必须模块级常量** | **内联 builder** |
| 列表增删位移 | `LinearTransition` / `CurvedTransition` 等 layout transition | 手搓位置插值 |
| 手势 / 滚动驱动 | worklet + shared value + `useAnimatedStyle` / `useAnimatedProps` | CSS API（**不响应 shared value 更新**：官方「Inline shared values won't trigger transitions since updating them doesn't cause re-renders」） |
| reduce-motion | 依赖 Reanimated 默认的 `ReduceMotion.System`，**不写显式重申** | `ReduceMotion.Never` |

两条范式细则：

- **「entering-exiting builder 必须模块级常量」有硬理由，不是风格偏好。** Reanimated 官方给的是「outside components **或** `useMemo`」二选一，而本仓 React Compiler 已开、禁手动 memo（[ADR-0020](./0020-react-doctor-as-agent-guardrail.md)），`useMemo` 那一支会撞 `react-doctor/react-compiler-no-manual-memoization`。⇒ 本仓只剩模块级常量这一支。现有 `PositionTpslSheetView.tsx:478-489` 是内联，两支都没走，已切实现票。
- **CSS animations / transitions 的载体必须是 `Animated.View` 或 `createAnimatedComponent(...)` 产出的组件**；且官方 caveat 需照顾：样式继承不支持、Yoga 百分比 margin 与浏览器语义不同可能导致 pacing 失真、绝对值与百分比混合插值可能不工作。

**另建一处 `motionTokens`**：当前 5 个时长字面量（180 / 100 / 160 / 240 / 200 ms）散在 3 个文件、无共享模块、`Easing` 零使用。收编到一处，新动画从 token 取值。

### 决策 4：reduce-motion 不是引库理由——本仓已有第一方实现且默认开启

这是本题唯一可能命中 ADR-0121 决策 2 判据②（「a11y 成本高到值得引：focus trap / live region / `BackHandler` / **reduce-motion** 这类」）的一条，故单列。

**判据②在本题上的输入值与在浮层族上不同**：

- 浮层族（0121）：focus trap / live region / `BackHandler` 在 RN 里**没有第一方实现**，只能自己写或引库 ⇒ 判据②成立。
- 本题：Reanimated 官方原话「**By default all animations are configured with `ReduceMotion.System`**」⇒ 「系统开启减弱动效 ⇒ 动画不播」这件事**零额外代码即已生效**。配套 API 也全是第一方自带：`useReducedMotion()` hook · `<ReducedMotionConfig />` 组件 · 每个 `withX` config 的 `reduceMotion` 字段 · 每个 layout builder 的 `.reduceMotion()` modifier。

两个候选在这条上也给不出增量：`moti` 的实现**就是转调 Reanimated 的同一枚 enum**（`use-motify.ts:169` 默认值 `ReduceMotion.System`），`@legendapp/motion` **完全没有**。

🔒 **不补根级 `<ReducedMotionConfig />`。** web 侧 ADR-0022 的根 `<MotionConfig reducedMotion="user">` 语义是「跟随系统」，而 Reanimated 的默认值 `ReduceMotion.System` 语义相同 ⇒ **两壳今天已经对称**。Reanimated 的 `<ReducedMotionConfig />` 默认行为是更强的「设备开启时禁用**所有**动画」，加它是**改语义**，不是补缺口。

⇒ 仓内那 2 处显式 `ReduceMotion.System`（`useLineTabsIndicator.ts:33` · `Coin.tsx:86`）是**重申默认值**，不是在补一个缺省的能力；新代码不必照抄，已切票删除以免被后人误读成「这里需要特殊处理」。

🔴 **但这条有一个真空白**：本仓**从未在开启「减弱动效」的设备上验证过任何一个动画**——全仓无相关测试、无 QA 记录、`agent-device` / `verify-mobile` 侧无对应用例。上面的结论是从官方文档推断的，不是实测的。已切验证票（**SIGLA-650，已回填**）。

### 决策 5：不加新的机器闸

> ⚠️ **已被 [ADR-0150](./0150-mobile-animation-never-via-nativewind-css-interop.md) 部分 supersede**：「零违例」的前提不成立——NativeWind `animate-pulse` 经 css-interop 在 JS 侧跑 `withRepeat(-1)`，卸载不停，在 UI 线程泄漏每帧回调（SIGLA-892）。NativeWind 动画 / 过渡类现由 tailwind corePlugins + ESLint 双闸封死。

本仓惯例是给硬规则配 lint / 探针，但这条不办：**零现存违例**（`ReduceMotion.Never` 全仓 0、RN `Animated` 在 mobile 生产代码 0、两个候选包未安装），不为假想失败模式建闸。已有覆盖面：`react-doctor/rn-prefer-reanimated`（warn）盯 JS-线程动画，`scripts/expo-matrix-guard.mjs` 盯判据⑥。规则出处走 ADR + `apps/mobile/AGENTS.md` 指针。

## Considered Options

- **引 `moti`** — 否。判据④硬红（18 个月零推送 / 19.5 个月零发版 / 维护者失联），且 `framer-motion@6` 作为硬 `dependencies` 与 React 19 peer 越界、必进 RN bundle。上游自己把「迁 Reanimated 4」当未完成工作（PR #389 open 未合、#396 closed 未 merge）。
- **引 `@legendapp/motion`** — 否。判据⑥落③态而判据① 拿不出官方举证；引擎是 RN 内置 `Animated`（非 transform/opacity 属性整条回落 JS 线程），与本仓 `rn-prefer-reanimated` 方向相反；reduce-motion 零支持。
- **自建一层薄 wrapper（本仓版 Moti）** — 否。它的价值等于消掉的重复量，而决策 2 实测重复量是 `withTiming` 2 处 / enter-exit 1 文件 / spring 0 处。为这个量级造抽象是净负：多一层要维护、要写测试、要教后人，还挡在 Reanimated 官方文档与本仓代码之间。
- **只裁「不引」，不写实现范式** — 否。本仓 CSS animations 用量为 0 ⇒ 一个纯否定的结论挡不住下次重提，也没兑现 FINDINGS §6.5 那张覆盖面对照表的价值。ADR-0120 决策 2 是同型先例。
- **先实测 moti 在本仓基线上会不会崩再裁** — 否。准入规则是「六判据全过才准入」，判据④已不过 ⇒ 崩不崩不构成准入条件。补测反而暗示「不崩就能引」，把判据④降级成摆设。代价已认：本 ADR 明写这条未实测，且否决**不**建立在「会崩」上。
- **结论只落 Linear comment + FINDINGS，不出 ADR** — 否。[SIGLA-619](https://linear.app/forsigner/issue/SIGLA-619) 票面明写「**不引的也要记，否则下一轮会有人重提**」；且决策 3 的范式是正面的实现约束，需要「决策 + 理由 + 复核条件」结构承载，清单行与 AGENTS.md 都放不下。
- **补根级 `<ReducedMotionConfig />` 与 web 的 `<MotionConfig>` 对称** — 否。语义已经对称（都是跟随系统），加它是把语义改成「禁用全部」。真缺口是零设备验证，用验证票补，不用组件补。

## Consequences

- **零新增依赖、零迁移。** `package.json` / `metro.config.js` / `tailwind.config.js` / `global.css` 全部不动。
- **规则是新增的，结论方向才是不变的——两件事分开读。** 本 ADR 的正面产出是决策 3 的范式表（本仓首次把 CSS animations 写成默认起点）+ 决策 4 把 reduce-motion 从「可能的引库理由」降级为「已由第一方默认覆盖 + 一张验证票」。
- **`apps/mobile/AGENTS.md` 加一行硬规则**：动画按场景三分——**挂载即播/循环 ⇒ CSS animations · state 过渡 ⇒ CSS transitions · mount/unmount ⇒ 模块级常量 builder · 手势/滚动 ⇒ worklet + shared value**；🔴 禁内联 entering/exiting builder（撞 React Compiler 禁手动 memo）、禁 `ReduceMotion.Never`、禁引声明式动画包装库。
- **切出 4 张实现票**：① 抽共享 reanimated test-kit，消 7 份手抄 `vi.mock` ② `PositionTpslSheetView.tsx:478-489` 的 4 个 builder 提模块级常量 ③ 建 `motionTokens` 收编 5 个时长字面量 + 删 2 处冗余 `ReduceMotion.System` ④ 在开启「减弱动效」的设备上验证动画行为。
- 🔴 **以下事实未实测，不得在后续讨论中被当成已验证**（唯二已闭环：决策 4 的 reduce-motion 主张，SIGLA-650 已实测，见下方第 0 条）：
  0. **决策 4 的 reduce-motion 主张**——**已实测（SIGLA-650）**：`withX` / entering-exiting 走 reanimated 通道，符合官方口径（`ReduceMotion.System` 零代码覆盖成立）；但覆盖范围**收窄为 reanimated 动画通道内**——三条第三方原生动画不随系统减弱动效，各为缺口（expo-image `transition` ⇒ SIGLA-694 · CSS animation 脉冲 ⇒ SIGLA-695 · pager-view 翻页 ⇒ SIGLA-696；见 [`docs/spikes/mobile-rn-libs/reduce-motion-FINDINGS.md`](../spikes/mobile-rn-libs/reduce-motion-FINDINGS.md)，Android 侧未验）。
  1. `moti@0.30.0` 在本仓基线（RN 0.86.3 / React 19.2.3 / reanimated 4.5.1）上的**实际运行结果**——未实装、未跑。
  2. `framer-motion` 6.x 与 12.x 在 `node-linker=hoisted` 扁平树里的**实际解析布局**——已知根 `node_modules/framer-motion` = `12.42.0`（来自 `packages/uikit` 的 `motion@^12.40.0`），moti 硬依赖 `^6.5.1`，`metro.config.js:53-103` 已为同类「一包两副本」问题写过两段 canonicalize，但本题**未验证**是否需要第三段。
  3. `@legendapp/motion@2.5.3` 在 Fabric 上的**实际行为**——上游零官方声明，源码侧只排除了三个常见破口。
  4. **任何性能与包体积数字**——本 ADR 零实测。npm 的 `unpackedSize` 是磁盘解包体积，**不等于 Hermes 字节码增量**，不得当结论用。SIGLA-609 的 harness 当前跑不起来（Maestro 驱动移植归 SIGLA-633）。
  5. `@legendapp/motion` 的**官方文档站正文未取到**（JS 渲染页），全部陈述来自 GitHub README / CHANGELOG / npm metadata / `npm pack` 解包源码。
- **SIGLA-634 / SIGLA-635 的 crosshair 与本 ADR 同向、无冲突**：ADR-0120 决策 2 已把它写死为「零新增依赖 + `"worklet"` 纯函数 + RNGH + `useAnimatedProps`」，正落在决策 3 范式表的「手势/滚动驱动」一格。
- **复核触发条件**（全部可证伪，任一转真即重开本题）：
  1. `moti` **同时**满足三条：合并 PR #389、发布声明支持 Reanimated 4 的版本、摘掉 `framer-motion@6` 依赖。
  2. `@legendapp/motion` 出官方 New Architecture 声明**且**补上 reduce-motion 支持。
  3. 本仓 entering-exiting 调用点扩散到 **> 5 个文件**，或 `withTiming` 调用点 **> 10** —— 重复量级达到值得抽象（决策 2 的实测基线是 1 文件 / 2 处）。
  4. Expo `bundledNativeModules.json` 开始收录任一候选（判据⑥ 从③态转①态，举证责任变化）。
  5. `apps/web` 与 `apps/mobile` 需要共享动画语义 —— 届时与 ADR-0022 的 `@sigla/uikit/motion` 单一 seam 模型合流，问题换形状，两壳的动画基建要一起重裁。
