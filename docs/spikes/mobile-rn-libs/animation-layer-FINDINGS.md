# 动画层：Reanimated 4 原语够不够，要不要补 Moti / Legend-Motion — SIGLA-640

> **票**：SIGLA-640（父票 SIGLA-606「mobile 第三方依赖准入判据与 RN 社区共识类库引入」）
> **性质**：纯调研，**只产出事实与引证，不做「引不引」的裁决**（裁决归后续 wayfinder grilling 会话）。
> **调研日期**：2026-09-11。所有版本号 / 仓库状态 / npm 指标均为当日现查，非训练记忆。
> **被测对象**：`moti`（`nandorojo/moti`，npm latest `0.30.0`）· `@legendapp/motion`（`LegendApp/legend-motion`，npm latest `2.5.3`）· 维持裸 `react-native-reanimated`。
> **本仓基线**（`apps/mobile/package.json` × `node_modules/expo/bundledNativeModules.json`，expo `57.0.21`）：Expo SDK 57 / RN 0.86.3 / React 19.2.3 / New Architecture 已开 / reanimated `~4.5.1` / react-native-worklets `0.10.1` / gesture-handler `~2.32.0` / pager-view `8.0.2` / screens `~4.26.2` / svg `15.15.4` / NativeWind `^4.2.5` + Tailwind `~3.4.17` / React Compiler 已开 / `node-linker=hoisted`。
> **前置约束**：[ADR-0121](../../adr/0121-mobile-component-layer-rn-primitives-as-behavior-source-no-rnr-registry.md)（SIGLA-614）已裁定不抄 RNR registry、自建 25 原语一个不动、将来浮层走 `@rn-primitives/<x>` 自己贴 className ⇒ **动画一律本仓自己写**。

---

## 1. 结论摘要（事实，不含裁决）

1. **仓内 Reanimated 用法是 8 个生产文件、两种形态**：① 手势 / pager 驱动的 UI-线程几何（`PercentSlider` / `SwipeTabs` / `LineTabs`，全部配纯函数 math + vitest）；② 两处极小的声明式动画（`Coin` 的图片淡入、TP/SL 选择器面板的 enter/exit）。**没有 `withSpring` / `withDecay` / `withRepeat` / `withSequence` / `withDelay` 的任何调用点**（§2.2）。
2. **可被「引库」消掉的重复样板，实测量级很小**：`withTiming` 调用点 **2 处**、`useAnimatedStyle` **6 处**、enter/exit builder **1 个文件 4 个 builder**、时长字面量 **5 个散在 3 个文件**、共享 timing/easing token 模块 **0 个**。**真正成规模的重复在测试侧**——7 个测试文件各手抄一份 `vi.mock("react-native-reanimated")`，而这份重复**引任何运行时动画库都不会减少**（§2.3）。
3. **`moti` 对 Reanimated 4 没有任何官方兼容声明，且有大量不兼容证据**：官方安装文档原话是「Version 2 and 3 are both compatible」，首页标语是「Powered by Reanimated 3」；上游仓库 `pushed_at = 2025-03-11`（距调研日 **18 个月**零推送），npm latest `0.30.0` 发布于 **2025-01-29**（**19.5 个月**无发版）；「upgrade to reanimated v4」的 PR #389 自 2025-08-22 开着未合，另一个同向 PR #396 于 2026-03-03 **closed 未 merge**；issue #391「Expo 54 and Reanimated 4.1.0 support」自 2025-09-11 开着，16 条评论里多人报「整个 App 崩」并已迁走（§3.2）。
4. **`moti` 还有一条与 Reanimated 无关的硬冲突：它把 `framer-motion@^6.5.1` 列为 `dependencies`（不是 peer、不是 optional），而 `framer-motion@6.5.1` 的 peer 是 `react: ">=16.8 || ^17.0.0 || ^18.0.0"` + `react-dom`——本仓是 React 19.2.3。** moti 的根导出 `AnimatePresence` 直接来自 framer-motion，`motify.tsx:1` 模块级 import `usePresence` / `PresenceContext` ⇒ framer-motion 6 必进 RN bundle（§3.2 / §7-F3）。
5. **`@legendapp/motion` 根本不跑在 Reanimated 上——它跑在 RN 内置 `Animated`**（`src/AnimatedComponents.ts` 全量 `createMotionComponent(Animated.View|Text|FlatList|Image|ScrollView|SectionList)`，全包 `grep reanimated` **0 命中**）。其 `useNativeDriver` 是逐次计算的：`createMotionComponent.tsx:195` 只有在**所有**动画 key 都落在 transform / opacity 时才为 true，否则整条动画回落 JS 线程。它自带 **零** reduce-motion 支持，官方文档 / README / CHANGELOG 对 New Architecture / RN 0.86 / Expo SDK 57 **零声明**（§3.3）。
6. **React Compiler 这条门槛在本仓是「看不见」的**：Expo 官方明写「the React Compiler will only run on application code (no node modules)」；`pnpm react-doctor` 本轮全量跑 **Scanned 1278 files**、输出里 `node_modules` 出现 **0 次**。⇒ 候选库内部的 `useMemo`（moti src 21 处）/ `React.memo`（2 处）/ `forwardRef`（6 处）**不会**让 react-doctor 掉分；掉分风险只来自本仓自己写的 wrapper 代码，而 moti 官方 API 文档明确要求消费方 `useMemo` 包 prop（`types.ts:34,53`），运行时还会 `console.warn` 劝你 memo（`progress/index.tsx:155`）——那才是会撞 `react-compiler-no-manual-memoization` 的面（§4）。
7. **reduce-motion 不是零：本仓已有 2 处显式 `ReduceMotion.System`**（`useLineTabsIndicator.ts:33`、`Coin.tsx:86`），而 Reanimated 官方文档写明「**By default all animations are configured with `ReduceMotion.System`**」⇒ 这 2 处是显式重申默认值，**不是**在补一个缺省的能力。缺口只在 1 处未覆盖（TP/SL 面板的 4 个 enter/exit builder 未链 `.reduceMotion(...)`，但 builder 同样默认 System）。web 壳的参照系是 `motion` 的根 `<MotionConfig reducedMotion="user">`（ADR-0022 / `AppRoot.tsx:249`）。**moti 的 reduce-motion 实现就是转调 Reanimated 的同一枚 enum**（`use-motify.ts:169`）；`@legendapp/motion` 零支持（§5）。
8. **Reanimated 4 的 CSS animations / transitions 是第一方的声明式层**，覆盖 keyframes + 8 个 `animation*` prop + 5 个 `transition*` prop + 100+ 可动画 style 属性（带 iOS/Android/Web 三列平台表），SWM 官方原话是它要解决「even a simple animation would require a shared value and an animated style worklet」这类场景，同时明确「worklets 与 shared values 在更复杂场景下仍是推荐做法」。Layout / Entering-Exiting 在 4.x 仍在，10 族预设 + `.reduceMotion()` / `.withCallback()` 等 modifier + `LayoutAnimationConfig`（iOS/Android，**web 不支持**）（§6）。
9. **判据⑥（SIGLA-620 三态）对两个候选都落 ③态**：`moti` / `@legendapp/motion` 都是纯 JS，`bundledNativeModules.json` 只收 Expo vendored 的**原生**模块，两者均 `NOT LISTED`（实测）。⇒ 按新措辞，须改由判据①②④ 独立举证 + 登记复核触发条件（§3.1）。

---

## 2. 仓内现状盘点（带 file:line）

### 2.1 谁在用 Reanimated —— 生产代码 8 个文件，全在 `apps/mobile`

`contexts/**` · `packages/**` · `apps/web/**` 对 `react-native-reanimated` 的引用数 = **0**（全仓 grep）。web 壳的动画层是另一套：`motion@^12.40.0` 锁在 `packages/uikit/package.json:82`，经 `@sigla/uikit/motion` 单一 seam 出口（ADR-0022）。

| # | 文件 | 形态 | 用到的 Reanimated API |
|---|---|---|---|
| 1 | `apps/mobile/src/ui/useLineTabsIndicator.ts:14-20` | LineTabs 下划线指示器 | `useSharedValue`×2（:56,:59）· `useAnimatedStyle`（:60）· `withTiming`（:82）· `ReduceMotion`（:33） |
| 2 | `apps/mobile/src/ui/LineTabs.tsx:3` | 指示条节点 | `Animated.View`（:120）+ `SharedValue` 类型 |
| 3 | `apps/mobile/src/ui/SwipeTabs.tsx:16` | pager 位移 + 动画高 | `useSharedValue`×2（:63,:65）· `useEvent` worklet（:68-75）· `useAnimatedStyle`（:76）· `Animated.createAnimatedComponent(PagerView)`（:21） |
| 4 | `apps/mobile/src/ui/usePercentSliderInteraction.ts:5` | 下单百分比滑杆手势 | `useSharedValue`×6（:54-59）· `runOnJS`（:123）· 3 个模块级 `"worklet"` 纯函数（:22,:33,:43）· `scheduleOnUI`（from `react-native-worklets`，:90,:105） |
| 5 | `apps/mobile/src/ui/PercentSlider.tsx:7` | 滑杆渲染 | `useAnimatedStyle`×3（:38,:64,:65）· `Animated.View`×3 |
| 6 | `apps/mobile/src/ui/Coin.tsx:4-9` | 远程 logo 淡入 | `useSharedValue`（:62）· `useAnimatedStyle`（:63）· `withTiming`（:84）· `ReduceMotion`（:86）· `Animated.Image`（:66） |
| 7 | `apps/mobile/src/screens/trade/positions/tpsl/PositionTpslSheetView.tsx:16` | 选择器底部升起面板 | **唯一的声明式 enter/exit**：`FadeIn.duration(160)` / `FadeOut.duration(160)`（:478-479）· `SlideInDown.duration(240)` / `SlideOutDown.duration(200)`（:488-489） |
| 8 | `apps/mobile/src/screens/trade/positions/tpsl/RoeSlider.tsx:4` | TP/SL ROE 滑杆 | **只有 `runOnJS`**（:31,:32）——零 shared value、零 `Animated.View`，位置由 React state `pct`（:25）驱动 |

### 2.2 票面点名的五个锚点逐条核对

- **LineTabs 指示器 + `lineTabsMath`** ✅ 在。几何判断全在 `lineTabsMath.ts`（纯函数，`lineTabsMath.test.ts` 有单测），hook 只做「布局表 → shared value → 样式」的接线；指示条位移**只有一个** shared value（分数 tab 位），接 pager 时改由 `onPageScroll` 每帧喂（`useLineTabsIndicator.ts:5-6` 自述）。
- **`usePercentSliderInteraction`** ✅ 在。**它不是动画，是手势跟随**——全文件零 `withTiming` / 零 `withSpring`，`visualPercent` 由 `onUpdate` 每帧直写。带两条窄 eslint 豁免（`:1` `react-hooks/immutability`、`:2` `react-hooks/refs`）。`PercentSlider.tsx:55-59` 另记着一条 SDK 57 实测踩坑（worklet 闭包按成员表达式的根标识符捕获，写 `interaction.x` 会把整个 `PanGesture` 拖进序列化 ⇒ 整屏 Render Error）。
- **SwipeTabs pager 位移** ✅ 在。**位移动画本身是 `react-native-pager-view` 的原生动画**，Reanimated 在这里只负责「读 pager 每帧的分数位」和「按分数位插值页高」——`SwipeTabs.tsx` 全文件零 `withTiming`。
- **sheetHost 的开合** ⚠️ **`apps/mobile/src/ui/sheetHost.tsx`（242 行）零 `react-native-reanimated` import**。开合动画 100% 是 `@gorhom/bottom-sheet` 的内置行为，仓内既没有自定义 `animationConfigs`，也没改缓动；唯一的动画相关配置是 `BottomSheetBackdrop` 的 `appearsOnIndex/disappearsOnIndex/opacity`（:190-203）。仓内自有的是**时序状态机**（`SHEET_PRESENTATION_SETTLE_MS` / `isDismissalInFlight`，ADR-0063），不是动画代码。
- **SIGLA-634/635 的 crosshair** 🔴 **尚未实现**。`ProbabilityChart.tsx:7` 仍是那句主动推迟的注释（「首版不做 hover/crosshair 读数……」），全仓 `crosshair` 在非 K 线代码里只有这一处**注释**命中；`FundingRateChart.tsx` 对 `Animated` / `reanimated` / `Gesture` 全部 0 命中。两票的范式已由 [ADR-0120](../../adr/0120-mobile-chart-two-axes-handrolled-svg-and-webview-tradingview.md) 决策 2 写死：零新增依赖、`"worklet"` 纯函数 + RNGH + `useAnimatedProps` 驱动 svg geometry、scrub 路径零 `runOnJS`。

### 2.3 🔴 重复样板量化（这是「引库」唯一可能的实质理由，故逐项数）

| 可能重复的东西 | 实测 | 明细 |
|---|---|---|
| `withTiming` 调用点 | **2** | `useLineTabsIndicator.ts:82` · `Coin.tsx:84` |
| `withSpring` / `withDecay` / `withRepeat` / `withSequence` / `withDelay` | **0 / 0 / 0 / 0 / 0** | 全仓无调用点 ⇒ **没有「每处都手搓 spring config」这回事** |
| `useAnimatedStyle` 调用点 | **6** | `PercentSlider.tsx:38,64,65` · `useLineTabsIndicator.ts:60` · `SwipeTabs.tsx:76` · `Coin.tsx:63` |
| enter/exit builder | **1 文件 / 4 个** | 全在 `PositionTpslSheetView.tsx:478-489` ⇒ **不构成「每处都手写 enter/exit」** |
| 动画时长字面量 | **5**（180 / 100 / 160 / 240 / 200 ms） | 散在 3 个文件；**无共享 timing/easing token 模块** |
| `Easing` import | **0** | 全仓零使用（缓动全走默认） |
| RN 内置 `LayoutAnimation` | **0** | 全仓零使用 |
| NativeWind `animate-*` 工具类 | **0** | 全仓零使用（SIGLA-618 裁定 skeleton 走 `animate-pulse` 的落地件尚未进代码） |
| `ReduceMotion` 显式书写 | **2** | `useLineTabsIndicator.ts:33` · `Coin.tsx:86` |
| **`vi.mock("react-native-reanimated")` 手抄块** | 🔴 **7** | `ui/SwipeTabs.test.tsx:36-54` · `ui/PercentSlider.test.tsx:55-77` · `ui/LineTabs.test.tsx:21-35` · `screens/trade/market-data/TradeMarketTypeTabs.test.tsx:21-27` · `screens/chart/SpotChartSurface.test.tsx:38-48` · `screens/chart/ChartBottomTabs.test.tsx:21-31` · `screens/markets/MarketsScreen.integration.test.tsx:29-35`。`tooling/` 下**无**共享 reanimated test-kit |

**事实陈述**：仓内唯一达到「7 份手抄」量级的重复是**测试 mock**；它由「测试要绕开 reanimated 的原生 / worklet 层」产生，与生产侧是否套一层声明式 API **正交**——换成 moti / legend-motion，这 7 个文件要 mock 的是新库（且 moti 的 mock 还要连带 framer-motion 的 `usePresence` / `PresenceContext`）。生产侧的 `withTiming`（2 处）与 enter/exit（1 文件）没有到「值得抽象」的重复量级，这是个可数的数字，不是判断。

---

## 3. 候选逐条过准入六判据

### 3.0 🔴 两个候选都是**运行时包**，不是 copy-paste registry

这条决定了适用哪套规则。ADR-0035 决策 3 的原判据（「**行为原语按需、surgical 引入**」，判的正是运行时包，现有落地件 `@gorhom/bottom-sheet` / `react-native-pager-view`）**直接适用**；ADR-0121 决策 1 把它改写成的新问法「**它把什么带进这个仓**」（拖尾运行时依赖 + token 词汇 + 构建配置）同样适用。ADR-0121 决策 2 的三条判据里，**判据②「a11y 成本高到值得引」**是本题唯一可能命中的一条（对应 §5），判据①（bottom sheet 表达不了）与判据③（不污染样式层）对动画层不直接同构。

### 3.1 判据⑥ —— SIGLA-620 的三态措辞（逐字引用票面原文）

SIGLA-620（状态 `Done`）的结论 comment 原文：

> **⑥ 该库不得成为升 Expo SDK 的单点阻塞。**
> Expo 矩阵 pin 是**证据**，不是规则。按三态分别处理：
>
> - **① 在矩阵内且版本对齐** —— 直接过，无需举证。
> - **② 在矩阵内但故意脱钉** —— 必须同时满足：(i) 在 `apps/mobile/package.json` 的 `expo.install.exclude` 登记；(ii) 写明脱钉理由；(iii) 写明升 Expo SDK 时的复核触发条件。
> - **③ 矩阵无收录** —— 矩阵不提供证据，改由判据 ①（New Architecture）②（config plugin / 纯 JS）④（维护活跃）**独立举证**，并同样登记复核触发条件。

本仓实测（`node_modules/expo/bundledNativeModules.json`，expo `57.0.21`）：

```
moti               => NOT LISTED
@legendapp/motion  => NOT LISTED
```

⇒ **两者均落 ③态**（与 ADR-0121 给 `@rn-primitives/*` 的定性同理：清单只覆盖 Expo vendored 的**原生**模块，纯 JS 包天然不在内）。故判据⑥ 本身不构成任一候选的否决项，举证责任被转移到判据 ①②④ —— 见下两节。

### 3.2 `moti` 逐条

| 判据 | 结论 | 证据 |
|---|---|---|
| ① New Architecture（Fabric / TurboModule）官方支持 | **无本包层面的声明；由 peer 传递** | `moti@0.30.0` 零原生模块（`files` 只有 `src`/`build`/`.d.ts`），自身与 Fabric 无关。它的 New Arch 属性完全由 peer `react-native-reanimated: "*"` 决定，而 Reanimated 4 「requires that your app uses the React Native New Architecture」（SWM 官方）。⚠️ peer 写的是 `"*"` ⇒ **不构成任何版本闸**，装上去不会有安装期报错 |
| ② Expo config plugin 可用或纯 JS | **✅ 纯 JS** | `package.json` 无 `plugin` / 无原生目录；不破 prebuild |
| ③ iOS + Android 双端对等 | **✅ 结构上对等** | 全部逻辑在 JS，唯一的平台分叉是 `interactions/pressable/hoverable.native.tsx` 与 `.tsx`（native vs web），iOS/Android 共用同一份 |
| ④ 近 12 个月有维护活动 | 🔴 **不过** | GitHub `pushed_at = 2025-03-11T20:26:04Z`（距 2026-09-11 **18 个月**）；`since=2025-09-11` 的 commit 数 = **0**；npm latest `0.30.0` 时间戳 `2025-01-29T15:16:12Z`（**19.5 个月**无发版），npm `time.modified` 同日。open issues **30**、open PRs **14**（最老 #324 停在 2023-11-17） |
| ⑤ 可退出（替换成本能估出） | **可估，本仓量级小** | 若引入，替换回裸 Reanimated 的成本 ≈ §2.3 的调用点数量级。上游社区已有迁走的实证（issue #391 里 macrozone 2026-03-24「i migrated away from moti with claude code」、zegenerative 2026-06-19「I migrated away」） |
| ⑥ Expo 矩阵（SIGLA-620 三态） | **③态** | `NOT LISTED`（§3.1） |

**🔴 对 Reanimated 4 的支持状态（本票核心核实项）**

- **官方 docs 的兼容声明只到 3**：安装页原话「Moti requires that you install `react-native-reanimated`. **Version 2 and 3 are both compatible.**」（moti.fyi/installation）；首页标语「**Powered by Reanimated 3**」（moti.fyi）；npm `description` 亦为「The universal React Native animation library, powered by **Reanimated 3**. 🦉」。**全站不存在任何 Reanimated 4 支持声明。**
- **devDependency 钉的是 `react-native-reanimated: "3.11.0"`**（`moti@0.30.0` 的 `package.json`）⇒ 上游 CI / example 从未在 4.x 上跑过。
- **符号层面逐个核实（本仓 `node_modules/react-native-reanimated@4.5.1` 的 `lib/typescript/index.d.ts`）**：moti 用到的 `useAnimatedStyle` / `useSharedValue` / `withTiming` / `withSpring` / `withDecay` / `withDelay` / `withRepeat` / `withSequence` / `runOnJS` / `ReduceMotion` / `BaseAnimationBuilder` / `EntryExitAnimationFunction` / `LayoutAnimationFunction` / `useDerivedValue` / `useAnimatedProps` / `useAnimatedReaction` / `Animated.createAnimatedComponent` —— **全部仍在 4.5.1 的 public export 里**。⇒ 「moti 依赖 Reanimated 内部 API」这一假说在 `0.30.0` 的源码上**不成立**（唯一的深路径引用是两行 `.d.ts` 里的 `react-native-reanimated/lib/typescript/Animated`，类型侧）。
- **但有一处静默语义漂移**：`use-motify.ts:113-114` 仍把 `restDisplacementThreshold` / `restSpeedThreshold` 透传进 spring config，而 Reanimated 4 的 `WithSpringConfig`（`commonTypes.d.ts:80`）已换成 `energyThreshold`（官方迁移指南：「withSpring no longer uses restDisplacementThreshold and restSpeedThreshold parameters, replaced with a single energyThreshold parameter」）。这两个 key 在 4.x 只作为 `ComplexAnimationBuilder` 上被标 `@deprecated` 的 no-op 方法留存。**表现是配置被无声忽略，不是崩**。
- **上游把「迁 4」当成未完成工作**：PR **#389「feat: upgrade to reanimated v4」** 创建于 `2025-08-22`、**至今 open、未 merge**；PR **#396「Migrate to Reanimated 4 with Expo 54 / RN 0.81 / React 19 compatibility」**（Copilot 起草）于 `2026-03-03` **closed 且 `merged: false`**。#396 的正文自陈：「Moti was pinned to Reanimated 3, framer-motion v6, and React 18. This blocks adoption on Expo 54 (RN 0.81 + React 19). framer-motion v6 crashes at runtime with React 19 (#383)」。
- **用户侧的不兼容证据**：issue **#391「Expo 54 and Reanimated 4.1.0 support」**（open，2025-09-11，16 条评论）——「my application has stopped working completely」（pedromozak）· 「My whole app crashed. Had to revert back to v3」（alexkey89）· 「After update to expo 54, my app crash too」（rdhox）· 「Just found moti decided not to use it because it still doesnt have reanimated 4」（bartusisman, 2026-01-03）· 「I guess moti is unusable at this stage」（alexkey89, 2026-01-22）。维护者 nandorojo 于 2025-11-05 回了一句「Hey this is strange...let me see what's going on!」，此后无进一步动作（仓库 `pushed_at` 仍停在 2025-03-11）。

**🔴 `framer-motion@^6.5.1` 是 `dependencies`，不是 peer**

```
moti@0.30.0  dependencies: { "framer-motion": "^6.5.1" }
             peerDependencies: { "react-native-reanimated": "*" }   ← 没有 react peer
```

- 它**必进 RN bundle**：`src/core/index.ts:2` `export { AnimatePresence } from 'framer-motion'`；`src/core/motify.tsx:1` `import { usePresence, PresenceContext } from 'framer-motion'`（模块级、非类型 import）；`src/index.tsx` `export * from './core'`。
- `framer-motion@6.5.1`（发布 `2022-07-14`，unpacked **2,063,238 B / 200 文件**）的 peer 是 `react: ">=16.8 || ^17.0.0 || ^18.0.0"` + `react-dom: ">=16.8 || ^17.0.0 || ^18.0.0"`（**react-dom 非 optional**）。本仓 React `19.2.3` ⇒ 落在范围外。本仓 `.npmrc` 无 `strict-peer-dependencies` ⇒ 安装期只出 warning，不拦。
- 对应的上游 issue：**#383「React 19 compatibility issue due to older framer-motion version」**（open，2025-07-03）报 `Cannot read properties of null (reading 'useRef')`；**#390**（open，2025-08-26）报 `Unable to resolve "tslib" from "node_modules/framer-motion/dist/es/render/dom/motion.mjs"`；**#397**（open，2026-02-22）报 `Cannot destructure property '__extends' of 'tslib.default' as it is undefined`。
- **本仓特有的叠加事实**：`packages/uikit` 已依赖 `motion@^12.40.0`，其树内 `framer-motion@12.42.0` **已经躺在根 `node_modules/`**（实测 `node_modules/framer-motion/package.json` version = `12.42.0`）。本仓 `node-linker=hoisted`（扁平），引 moti 即要求 `framer-motion` 的 **6.x 与 12.x 两个 major 在同一棵扁平树里共存**。本仓 `metro.config.js` 已为「同一包多副本 → metro 当两个模块」这一类问题留了两段 canonicalize 代码（`react-native-css-interop`、`valtio`，:53-103）。**具体解析结果未实测**（见 §8）。

**体积与依赖树**（npm registry 实测）：`moti@0.30.0` unpacked **778,634 B / 228 文件**；传递拉入 `framer-motion@6.5.1` unpacked **2,063,238 B / 200 文件**，后者再拉 `tslib` / `framesync@6.0.1` / `popmotion@11.0.3` / `hey-listen` / `@motionone/dom@10.12.0` / `style-value-types@5.0.0` / `@emotion/is-prop-valid@^0.8.2`。**许可证**：moti `MIT`，framer-motion `MIT`。**周下载量**：`moti` 296,090（2026-09-04→09-10）。

**Expo SDK 57 官方背书**：无。Expo 的 `react-native-reanimated` SDK 页不提及任何声明式包装库；`bundledNativeModules.json` 无收录。

### 3.3 `@legendapp/motion` 逐条

| 判据 | 结论 | 证据 |
|---|---|---|
| ① New Architecture 官方支持 | **官方零声明**；源码层面无已知 New-Arch 禁用 API | README / 官方 docs / CHANGELOG 对 New Architecture / Fabric **零提及**；GitHub 搜 `new architecture OR fabric OR reanimated in:title,body` 的 issue 命中 `total_count = 0`。源码侧实测：`setNativeProps` / `findNodeHandle` / `UIManager` / `requireNativeComponent` 在 `src/` 全部 **0 命中**（这三者是 New Arch 上最常见的破口）。引擎是 RN 内置 `Animated` |
| ② Expo config plugin 可用或纯 JS | **✅ 纯 JS** | 无原生目录、无 plugin。可选子路径 `./linear-gradient-expo` 才需要 `expo-linear-gradient`（devDep，非强制） |
| ③ iOS + Android 双端对等 | **✅ 结构上对等** | 无 `.ios.` / `.android.` 分叉文件 |
| ④ 近 12 个月有维护活动 | **✅ 勉强过（边界值）** | `pushed_at = 2025-10-17T10:53:37Z`（距 2026-09-11 约 **10.8 个月**）；`since=2025-09-11` 的 commit 数 = **21**（全部集中在 2025-10-16/17 的 2.5.0→2.5.3 那一波）；最新发版 `2.5.3` = `2025-10-17`。open issues **9**、open PR **1**。⚠️ **距今最近的一次活动就是这一波**，此后近 11 个月零 commit |
| ⑤ 可退出 | **可估** | API 面窄（Motion.View/Text/Image/ScrollView/FlatList/SectionList/Pressable + AnimatePresence），无 worklet 概念 |
| ⑥ Expo 矩阵（SIGLA-620 三态） | **③态** | `NOT LISTED`（§3.1） |

**引擎事实（本题最关键的一条）**：

```
src/AnimatedComponents.ts
  export const View = createMotionComponent(Animated.View)     ← Animated 来自 'react-native'
  export const Text = createMotionComponent(Animated.Text)
  ...
全包 grep 'reanimated' → 0 命中
```

`createMotionComponent.tsx:195`：
```ts
const useNativeDriver = !animatePropsRecord && animKeys.every((key) => !!OtherNativeKeys[key] || !!TransformKeys[key]);
```
`OtherNativeKeys` 只有 `opacity`，`TransformKeys` 是 13 个 transform。⇒ 只要动画里出现 `width` / `height` / `backgroundColor` / `borderRadius` 等任一非 transform 属性，**整条动画的 `useNativeDriver` 变 false，跑 JS 线程**。这与 RN 官方文档的口径一致：「The main limitation is that you can only animate non-layout properties: things like `transform` and `opacity` will work, but Flexbox and position properties will not.」

**与本仓护栏的关系（事实陈述，非裁决）**：`pnpm react-doctor` 的默认启用规则里有 `react-doctor/rn-prefer-reanimated`（warn），其说明原文是「Use `import Animated from 'react-native-reanimated'` so animations run on the UI thread instead of the JS thread, which keeps them smooth.」——该规则针对的是**本仓代码**里的 RN `Animated` import，不是库内部；引 `@legendapp/motion` 后本仓代码 import 的是 `@legendapp/motion`，规则不会直接触发。

**其它实测事实**：

- `peerDependencies`：`react: ">=16"` · `react-native: "*"` · **`nativewind: ">=4.0.0"`**（2.5.1 的 commit message 是「fix: peerDependencies were too aggressive」）。本仓 NativeWind `^4.2.5` 满足。⚠️ 这条 peer 也意味着上游 issue **#23「react-native-reanimated dependency」**（open，2026-04-28）所指的传递链成立：`@legendapp/motion → nativewind → react-native-css-interop → react-native-reanimated`。
- `dependencies`：只有 `@legendapp/tools@2.0.1`（unpacked **36,574 B / 55 文件**）。**依赖树是本轮所有候选里最小的。**
- 体积：`@legendapp/motion@2.5.3` unpacked **241,489 B / 99 文件**。**许可证** `MIT`。**周下载量** 103,348（2026-09-04→09-10）。
- 🔴 **reduce-motion：零支持**。`grep -i 'reducemotion|accessibilityinfo|reduce'` 在 `src/` **0 命中**；README「Highlights」9 条里无 a11y 项；CHANGELOG 全文无 a11y 条目。
- 🟠 **`useTransformOrigin.ts` 条件调用 hooks**：文件头 `:1` 就是 `/* eslint-disable react-hooks/rules-of-hooks */`，`:45` `if (everDidLayout) {` 里包着 `:46` `useState(...)` 与 `:47` `useCallback(...)`。这是 Rules of Hooks 的已知违反（库自己标注了豁免）。本仓 React Compiler 不编译 node_modules（§4），故不会因此 bail，但它是该包的一条真实健壮性事实。
- **Expo SDK 57 官方背书**：无。
- **官方文档可达性**：`legendapp.com/dev/motion` 与 `legendapp.com/open-source/motion` 均为 JS 渲染页，本轮 WebFetch 取不到正文；能拿到的一手材料是 GitHub README + CHANGELOG + npm metadata + 源码（均已引在上表）。

### 3.4 维持裸 `react-native-reanimated`（对照项）

| 判据 | 结论 | 证据 |
|---|---|---|
| ① New Architecture | **✅ 强制要求** | SWM 官方：「Reanimated 4.x supports only the New Architecture and drops support for the Legacy Architecture」 |
| ② config plugin / 纯 JS | **✅ Expo 一等公民** | Expo SDK 页：「No additional configuration is required. Reanimated Babel plugin is automatically configured in babel-preset-expo when you install the library.」 |
| ③ 双端对等 | ✅ | 官方平台表 Android / iOS / Web 三列 |
| ④ 维护活跃 | ✅ | 周下载 6,186,060（2026-09-04→09-10） |
| ⑤ 可退出 | n/a（已在仓内，且是 `@gorhom/bottom-sheet` / pager-view 的底座） | |
| ⑥ Expo 矩阵 | **①态** | `bundledNativeModules.json`：`react-native-reanimated = 4.5.1`、`react-native-worklets = 0.10.1`；本仓装 `~4.5.1` / `0.10.1` ⇒ **在矩阵内且版本对齐** |

版本闸实测（`node_modules/react-native-reanimated/package.json` + `compatibility.json`）：`peerDependencies` = `react-native: "0.83 - 0.86"` + `react-native-worklets: "0.10.x"`；`compatibility.json` 的 `fabric["4.5.x"]` = RN `["0.83","0.84","0.85","0.86"]` × worklets `["0.10.x"]`。本仓 RN `0.86.3` / worklets `0.10.1` ⇒ **落在官方声明矩阵正中**。

---

## 4. 🔴 React Compiler 相容性（本仓特有门槛）

### 4.1 结论先摆事实：Compiler 不看 node_modules，react-doctor 也不看

- **Expo 官方**（React Compiler 指南）原话：「**the React Compiler will only run on application code (no node modules), and only when bundling for the client**」。本仓 React Compiler 由 `app.json` 的 `experiments.reactCompiler` 打开、`babel-preset-expo` 按 Metro caller 挂载（`apps/mobile/babel.config.js:5-6` 的注释即此）。
- **`pnpm react-doctor` 实测**（`react-doctor@0.7.2`，2026-09-11 全量跑）：输出首行 `✔ Scanned 1278 files in 2.5s`；整份输出里字符串 `node_modules` 出现 **0 次**。`doctor.config.ts` 的 `ignore.files` 只排了 `**/docs/**` 与 `**/vendor/**`，没有 node_modules 条目 —— 说明工具本身默认就不进。

⇒ **候选库内部的 memo 用量不会让 `pnpm react-doctor` 掉分。** 为完整性仍给出实测数字：

| 包 | `useMemo` | `useCallback` | `memo(` | `forwardRef` |
|---|---|---|---|---|
| `moti@0.30.0` `src/` | **21** | 3 | **2**（`skeleton/skeleton.tsx:115`、`skeleton/skeleton-new.tsx:103`，均为 `React.memo`） | **6** |
| `@legendapp/motion@2.5.3` `src/` | 3 | 4 | 0 | 2 |

### 4.2 🔴 掉分风险来自本仓 wrapper 代码，而 moti 的**官方 API 契约就要求消费方手动 memo**

`react-doctor/react-compiler-no-manual-memoization`（Maintainability，**warn**，默认启用）的说明原文：「Delete the `useMemo` / `useCallback` / `memo` call and use the plain value or component. React Compiler caches it for you.」

moti 的公开 API 文档（源码 JSDoc，会直接出现在 IDE 提示里）：

- `interactions/pressable/types.ts:34` —— 「It's recomended that you memoize this prop with `useMemo`.」（`transition` prop），示例代码是 `transition={useMemo(() => ({hovered, pressed}) => {...}, [])}`
- `interactions/pressable/types.ts:53` —— 同一句，针对 `animate` prop
- `components/progress/index.tsx:155` —— **运行时 `console.warn`**：「…This can reduce animation performance. **Please memoize these props with useMemo**, or create them outside of render code.」
- `components/progress/index.tsx:71` —— 上游自陈的 TODO：「this won't be necessary once Moti memoizes props for you.」

⇒ 按 moti 官方推荐写法接线，本仓 wrapper 每处 `MotiPressable` 都会引入 `useMemo` ⇒ 每处一条 `react-compiler-no-manual-memoization` warning。

**同型事实（不是候选库独有）**：Reanimated 官方的 Entering/Exiting 文档也给出「Use animation builders outside components or with `useMemo` for optimal performance」的建议 —— 但它给的是**二选一**，其中「outside components」（模块级常量）不触发该规则；本仓 `PositionTpslSheetView.tsx:478-489` 现在是内联 builder，两条路都没走。

### 4.3 现有基线（供对照，非本票造成）

`pnpm react-doctor` 全量：**481 issues**（Security 1 error / 5 warn · Bugs 64 warn · Performance 6 error / 30 warn · Accessibility 32 warn · Maintainability 342 warn · Correctness 1 warn）。其中 `Redundant manual memoization ×118 across 48 files` 已是存量（工具自己提示「Migration-scale change: sample before you sweep」）。分项目：`mobile` 45 issues、`web` 84、`@sigla/uikit` 83、`sigla-root` 246。⚠️ `--score` 与本仓强制的 `--no-telemetry` 互斥（`Cannot combine --score with --no-telemetry`），**本仓拿不到数字化 score**，收尾闸只能比对 issue 条数与 error/warning 分布。

与动画直接相关的 react-doctor 规则清单（当前生效档位）：

| 规则 | 档位 | 说明原文（节选） |
|---|---|---|
| `react-doctor/no-layout-property-animation` | **error**（默认） | 「Use `transform: translateX()` or `scale()` instead…」 |
| `react-doctor/rn-animate-layout-property` | **off**（默认 opt-in，已 Retired） | 「Retired: Reanimated `useAnimatedStyle` can safely drive layout-affecting properties on the UI thread, so this pattern should not be flagged.」 |
| `react-doctor/rn-animation-reaction-as-derived` | warn | 「This useAnimatedReaction just copies one value to another. Replace it with `useDerivedValue(...)`」 |
| `react-doctor/rn-prefer-reanimated` | warn | 「Use `import Animated from 'react-native-reanimated'` so animations run on the UI thread instead of the JS thread」 |
| `react-doctor/rn-pressable-shared-value-mutation` | warn | 「This press animation runs on the JS thread… Wrap it in `<GestureDetector gesture={Gesture.Tap()...}>`」 |
| `react-doctor/use-lazy-motion` | warn | 「Use `import { LazyMotion, m } from "framer-motion"` with `domAnimation` features. Saves about 30kb.」（web 侧，已由 ADR-0022 满足） |

---

## 5. reduce-motion

### 5.1 本仓今天的覆盖面（grep 全仓，排除 node_modules）

| 位置 | 内容 |
|---|---|
| `apps/mobile/src/ui/useLineTabsIndicator.ts:15,33` | `import { ReduceMotion }` + `const INDICATOR_TIMING = { duration: 180, reduceMotion: ReduceMotion.System }` |
| `apps/mobile/src/ui/Coin.tsx:5,86` | `import { ReduceMotion }` + `withTiming(1, { duration: 100, reduceMotion: ReduceMotion.System })` |
| `apps/mobile/src/screens/trade/positions/tpsl/PositionTpslSheetView.tsx:478-489` | 🟠 4 个 enter/exit builder **未链** `.reduceMotion(...)` |
| `apps/mobile/**` 其它 | `AccessibilityInfo` / `isReduceMotionEnabled` / `useReducedMotion` 命中 **0** |
| `apps/web/src/style/global.css:137` · `apps/web/src/platform/shell/BootFallback.tsx:74` · `apps/web/src/pages/landing/landingReveal.ts:7,21` · `packages/widgets/src/tradingview/overlay/applyOverlays.ts:303` · `tooling/test-evidence/src/html-template.ts:141` | web 侧的 `prefers-reduced-motion` / `matchMedia` 处理 |
| `packages/uikit/src/motion/index.ts:20` + `apps/web/src/boot/AppRoot.tsx:247-249` | **web 参照系**：seam 导出 `useReducedMotion`，根 provider `<MotionConfig reducedMotion="user">`，ADR-0022 决策 3 把「a11y 由根 provider 单点接管」写成引 `motion` 的正当性之一 |

### 5.2 🔴 Reanimated 自带的覆盖面（官方文档口径）

Reanimated Accessibility 指南原话：**「By default all animations are configured with `ReduceMotion.System`.」** 三态语义：

- `ReduceMotion.System` —— 「adjusts the animation behavior based on whether the reduced motion accessibility setting is activated on the device」
- `ReduceMotion.Always` —— 「animation is consistently disabled, regardless of the device's accessibility configuration」
- `ReduceMotion.Never` —— 「ensures that the animation remains enabled at all times」

开启后的具体行为（官方逐条）：`withTiming` / `withSpring` **立即返回 `toValue`**；`withDecay` 立即返回当前值；`withDelay` 立即启动下一段；**layout 与 entering 动画瞬间到达终点，exiting 动画与 shared transition 被整条省略**。

配套 API：

- `useReducedMotion()` hook —— 「returns a boolean indicating whether the reduced motion setting was enabled when the app started」；官方 remark：「In contrast to `AccessibilityInfo.isReduceMotionEnabled()`, the `useReducedMotion` hook lets you get the value synchronously. However, changing the reduced motion system setting doesn't cause your components to rerender.」
- `<ReducedMotionConfig />` 组件 —— 「lets you change behavior in response to the device's reduced motion accessibility setting. By default it disables all animation when the reduced motion is enabled on a device.」
- 每个 `withX` 的 config 上有 `reduceMotion?: ReduceMotion`；每个 layout builder 上有 `.reduceMotion(ReduceMotion)` modifier。

⇒ **手搓成本的事实形状**：本仓要拿到「系统减弱动效 ⇒ 动画不播」这件事，**零额外代码即已生效**（默认 `System`）；仓内那 2 处显式写法是重申默认值。要做「全局一处开关 / 逐处强制 Always/Never」则需 `<ReducedMotionConfig/>` 一个组件或逐处链 modifier —— 这与 web 侧 ADR-0022 用根 `<MotionConfig reducedMotion="user">` 收口是同一形状，**且 Reanimated 侧的组件是第一方自带的，不需要引包**。

### 5.3 候选库的 reduce-motion 支持

| 候选 | 支持 | 证据 |
|---|---|---|
| `moti@0.30.0` | **有，但实现就是转调 Reanimated 的同一枚 enum** | `src/core/use-motify.ts:17` `import { ReduceMotion }`；`:169` `let reduceMotion = ReduceMotion.System`（默认值）；`:116,:182-194,:203-204,:220-227,:244,:278,:299,:325,:491` 把 `reduceMotion` 逐 key 合并进 timing/spring/decay/sequence config。**⇒ 它没有新增能力，只是把 Reanimated 已有的默认值再传一遍。** 官方文档站无独立的 a11y / reduce-motion 页 |
| `@legendapp/motion@2.5.3` | 🔴 **零** | `src/` grep `reducemotion` / `reduce` / `accessibilityinfo` **0 命中**；README / CHANGELOG 零提及。它跑在 RN `Animated` 上，RN 内置 `Animated` 本身不读系统 reduce-motion 偏好（RN 官方 Animations 文档未提供任何相关机制） |

### 5.4 与 ADR-0121 决策 2 判据②「a11y 成本高到值得引」的同型关系

ADR-0121 决策 2 判据②原文：

> **2. a11y 成本高到值得引。** focus trap / live region / `BackHandler` / reduce-motion 这类。纯视觉的东西（separator / skeleton / badge）自己写更便宜——SIGLA-618 已裁定 skeleton 走 NativeWind 内置 `animate-pulse`，零新代码零新依赖。

**同型点**：该判据把 `reduce-motion` 逐字列进「a11y 成本高到值得引」的清单，所以本题确实落在判据②的射程内。

**本题与浮层族的差别（事实，不是裁决）**：ADR-0121 里判据②之所以对 `@rn-primitives/*` 成立，是因为 focus trap / live region / `BackHandler` 在 RN 里**没有第一方实现**，只能自己写或引库；而 reduce-motion 在本仓的底座里**已有第一方实现并默认开启**（§5.2），且两个候选中一个是转调它（moti）、另一个是完全没有（legend-motion）。即：判据②在本题上的输入值与在浮层族上的输入值不同 —— 前者「已有第一方默认实现」，后者「无第一方实现」。

---

## 6. Reanimated 4 的声明式覆盖面（CSS animations / transitions / layout animations）

### 6.1 CSS animations —— 4.x 的旗舰新增

SWM 官方 Reanimated 4 发布文「CSS-based animations and transitions API is the key highlight of this release」，并写明它要吃掉的场景是「even a simple animation would require a shared value and an animated style worklet」，建议「start adopting the CSS API」用于 state-controlled animations；同时保留边界：**「Using worklets and shared values is still the recommended approach when it comes to more complex scenarios」**（gesture-driven / scroll-driven / orchestrated）。

文档目录（`docs/category/css-animations/`）共 9 页：**Overview · `animationName` · `animationDuration` · `animationDelay` · `animationTimingFunction` · `animationDirection` · `animationIterationCount` · `animationFillMode` · `animationPlayState`**。

- **`animationName`** 收 keyframes 对象，「maps offsets (`from`, `to`, or percentages like `50%`) to the styles at that point in the timeline」；**直接传对象，不是字符串引用**。
- **`animationIterationCount`**：`CSSAnimationIterationCount = 'infinite' | number`，默认 `1`。
- **`animationFillMode`**：`CSSAnimationFillMode = 'none' | 'forwards' | 'backwards' | 'both'`；可传数组，顺序对应 `animationName` 传的样式属性数组。
- **`animationDirection`** / **`animationPlayState`** / **`animationDelay`** / **`animationTimingFunction`**（配套 `cubicBezier` / `linear` / `steps` 三个 easing 工厂，见 `lib/typescript/css/index.d.ts` 的 export）。
- **载体要求**：必须用 `Animated.View` 或 `createAnimatedComponent(...)` 产出的组件。
- **官方定位**：「self-contained, declarative motion: loading spinners, pulsing badges, looping attention-grabbers」，「They're the recommended starting point for most animation needs」；反面「For interactive or gesture-driven motion, developers should use `useAnimatedStyle` instead」。
- **代码侧实测**（`node_modules/react-native-reanimated@4.5.1`）：`lib/typescript/index.d.ts` 有 `export * from './css'`，`css/index.d.ts` 导出 `createCSSAnimatedComponent` / `cubicBezier` / `linear` / `steps` / `* from './stylesheet'` + 全套 `CSSAnimation*` / `CSSTransition*` 类型。

### 6.2 CSS transitions

五个 prop：**`transitionProperty`**（「tells Reanimated which style properties to watch」）· **`transitionDuration`** · **`transitionTimingFunction`** · **`transitionDelay`** · **`transitionBehavior`**（「how discrete properties are handled」）。

触发条件（官方）：「a transition runs when a watched property changes **between renders**」，且要求 ① 样式打在 Animated 组件上 ② 新值来自 re-render（state / props）。**明确不响应 shared value 更新**（「Inline shared values won't trigger transitions since updating them doesn't cause re-renders」）。复杂编排仍指回「use the shared values API with `useAnimatedStyle`」。

### 6.3 可动画属性白名单

官方「Supported style properties」页给出 iOS / Android / Web 三列表，覆盖 100+ 属性（flex 布局、尺寸、margin/padding、定位、颜色、transform、border、文本、opacity 等）。

- **平台受限**：`flexBasis`（仅 Web）· `boxSizing`（仅 Web）· `textDecorationColor`（iOS/Web）· `elevation`（仅 Android）· `tintColor`（Android/iOS）· shadow 系各平台不同。
- **明确不支持**：`transformMatrix` · `rotation` · `scaleX` · `scaleY` · `translateX` · `translateY`（散写形式；用 `transform` 数组或 4.4.0+ 的扁平 prop）· `overlayColor` · `borderCurve` · `objectFit` · `writingDirection`。
- **硬 caveat**：「Style inheritance is not supported. Properties that would normally inherit values must be provided separately.」· text-shadow / box-shadow 在 Web 上必须把全部相关属性写进每一帧 · Yoga 的百分比 margin 与浏览器语义不同，可能导致「incorrect animation pacing」· 绝对值与百分比混合插值（margin / border-radius）可能不工作 · iOS 的 image `tintColor` 必须在挂载时的 style 对象里初始化。

### 6.4 Layout / Entering-Exiting 在 4.x 的状态

- **仍在，且是全量的**：`lib/typescript/index.d.ts` 从 `./layoutReanimation` 导出 10 族预设（Fade / Bounce / Flip / LightSpeed / Pinwheel / Roll / Rotate / Slide / Stretch / Zoom）+ `Layout` / `LinearTransition` / `FadingTransition` / `SequencedTransition` / `JumpingTransition` / `CurvedTransition` / `EntryExitTransition` / `Keyframe` / `BaseAnimationBuilder` / `ComplexAnimationBuilder`。
- **Modifier**：`.duration()` · `.easing()` · `.springify()` · `.damping()` · `.mass()` · `.stiffness()` · `.overshootClamping()` · `.energyThreshold()` · `.delay()` · `.randomDelay()` · **`.reduceMotion(ReduceMotion)`** · `.withInitialValues()` · `.withTargetValues()`（4.4.0+） · `.withCallback()`。
- **平台**：Android ✅ / iOS ✅ / Web ✅（备注「Spring-based animations are yet to be introduced to the web」）。
- **`LayoutAnimationConfig`**：「a component that lets you skip entering and exiting animations」，props `skipEntering` / `skipExiting`；**Android / iOS 支持，Web 不支持**。
- **已知 caveat**（官方 Remarks）：`nativeID` 被内部用于配置 entering 动画，覆盖它会让 entering 不播；非动画父节点被移除时子节点的 exiting 会触发但不等待完成，需 `collapsable={false}`。

### 6.5 覆盖面对照（只陈述覆盖 / 不覆盖，不下结论）

| 声明式动画层的典型需求 | Reanimated 4 内置覆盖 | 出处 |
|---|---|---|
| 挂载即播的 keyframe 序列（spinner / pulse / 循环） | ✅ CSS animations（`animationName` + `animationIterationCount: 'infinite'`） | §6.1 |
| state 变化 → 自动过渡（A→B） | ✅ CSS transitions（`transitionProperty` + `transitionDuration`） | §6.2 |
| mount / unmount 动画（`from` / `exit`） | ✅ Entering/Exiting builders（10 族预设） | §6.4 |
| 列表项增删的位置过渡 | ✅ `LinearTransition` / `CurvedTransition` 等 layout transition | §6.4 |
| 变体 / 编排（variants、sequence） | ⚠️ 无「variants」概念；编排走 `withSequence` / `withDelay` 或 CSS keyframes 的百分比 offset | §6.1 / index.d.ts |
| `whileHover` / `whileTap` 语义糖 | ❌ 无内置；走 RNGH `Gesture.Tap()` + shared value | — |
| 跳过某段子树的 enter/exit | ✅ `LayoutAnimationConfig`（web 不支持） | §6.4 |
| reduce-motion | ✅ 默认 `ReduceMotion.System` + `<ReducedMotionConfig/>` + 逐处 modifier | §5.2 |
| 手势 / 滚动驱动 | ✅ worklet + shared value（官方明确这仍是推荐路径，CSS API 不覆盖） | §6.1 |
| skeleton / shimmer | 🔶 CSS animations 可表达；moti 另有 `moti/skeleton` 子路径（其实现依赖 `expo-linear-gradient` 或 `react-native-linear-gradient`，见 `moti/package.json` devDeps + `skeleton/expo.tsx` / `skeleton/native.tsx`）。SIGLA-618 已裁定本仓 skeleton 走 NativeWind `animate-pulse` | §6.1 / ADR-0121 决策 2 判据② |

---

## 7. 关键事实与引证

### Expo 官方

- **F1** React Compiler 只编译应用代码：「the React Compiler will only run on application code (no node modules), and only when bundling for the client」；`app.json` `experiments.reactCompiler`；per-dir `sources` 过滤；per-component `'use no memo'` —— <https://docs.expo.dev/guides/react-compiler/>
- **F2** Reanimated 在 Expo 的安装与配置：「No additional configuration is required. Reanimated Babel plugin is automatically configured in babel-preset-expo when you install the library.」 —— <https://docs.expo.dev/versions/latest/sdk/reanimated/>
- **F3** SDK 57 矩阵（本机实测 `node_modules/expo/bundledNativeModules.json`，expo `57.0.21`）：`react-native-reanimated = 4.5.1` · `react-native-worklets = 0.10.1` · `react-native-gesture-handler = ~2.32.0` · `react-native-pager-view = 8.0.2` · `react-native-screens = ~4.26.0` · `react-native-svg = 15.15.4` · `@shopify/react-native-skia = 2.6.2`；`moti` 与 `@legendapp/motion` 均 **NOT LISTED**。线上同一份：<https://github.com/expo/expo/blob/sdk-57/packages/expo/bundledNativeModules.json>

### React Native 官方 / Reanimated 官方

- **F4** RN 内置 `Animated` 的 native driver 限制：「The main limitation is that you can only animate non-layout properties: things like `transform` and `opacity` will work, but Flexbox and position properties will not.」 —— <https://reactnative.dev/docs/animations>
- **F5** Reanimated 4 只支持 New Architecture + worklets 拆包 + `withSpring` 阈值参数替换：「Reanimated 4.x supports only the New Architecture and drops support for the Legacy Architecture」；「Worklets implementation has been moved to a separate library named `react-native-worklets`」；「`withSpring` no longer uses `restDisplacementThreshold` and `restSpeedThreshold` parameters, replaced with a single `energyThreshold` parameter」 —— <https://docs.swmansion.com/react-native-reanimated/docs/guides/migration-from-3.x/>
- **F6** Reanimated 4 发布文（CSS API 是 key highlight；worklets 仍是复杂场景的推荐做法） —— <https://swmansion.com/blog/reanimated-4-stable-release-the-future-of-react-native-animations-ba68210c3713>
- **F7** CSS animations 目录与 Overview（9 页；`animationName` 收 keyframes 对象；需 Animated 组件；「For interactive or gesture-driven motion… use `useAnimatedStyle`」） —— <https://docs.swmansion.com/react-native-reanimated/docs/category/css-animations/> · <https://docs.swmansion.com/react-native-reanimated/docs/css-animations/overview>
- **F8** `animationIterationCount`（`'infinite' | number`，默认 1） —— <https://docs.swmansion.com/react-native-reanimated/docs/next/css-animations/animation-iteration-count/>
- **F9** `animationFillMode`（`'none' | 'forwards' | 'backwards' | 'both'`，可传数组） —— <https://docs.swmansion.com/react-native-reanimated/docs/next/css-animations/animation-fill-mode/>
- **F10** CSS transitions Overview（5 个 prop；「a transition runs when a watched property changes between renders」；不响应 shared value） —— <https://docs.swmansion.com/react-native-reanimated/docs/css-transitions/overview>
- **F11** 可动画 style 属性白名单与平台表 + 全部 caveat（含「Style inheritance is not supported」） —— <https://docs.swmansion.com/react-native-reanimated/docs/guides/supported-properties/>
- **F12** Accessibility 指南：「By default all animations are configured with `ReduceMotion.System`」+ 三态语义 + 开启后 withTiming/withSpring/withDecay/withDelay/layout/entering/exiting 的逐条行为 —— <https://docs.swmansion.com/react-native-reanimated/docs/guides/accessibility/>
- **F13** `useReducedMotion`（同步取值；系统设置变化不触发重渲染） —— <https://docs.swmansion.com/react-native-reanimated/docs/device/useReducedMotion/>
- **F14** `ReducedMotionConfig`（默认在设备开启 reduce motion 时禁用所有动画） —— <https://docs.swmansion.com/react-native-reanimated/docs/device/ReducedMotionConfig/>
- **F15** Entering/Exiting 动画（10 族预设、全部 modifier 含 `.reduceMotion()`、三端平台表、`nativeID` / `collapsable` caveat） —— <https://docs.swmansion.com/react-native-reanimated/docs/layout-animations/entering-exiting-animations/>
- **F16** `LayoutAnimationConfig`（`skipEntering` / `skipExiting`；Android/iOS 支持、**Web 不支持**） —— <https://docs.swmansion.com/react-native-reanimated/docs/layout-animations/layout-animation-config/>
- **F17** 本机实测版本闸：`node_modules/react-native-reanimated/package.json` peer = `react-native: "0.83 - 0.86"` + `react-native-worklets: "0.10.x"`；`compatibility.json` `fabric["4.5.x"]` = RN 0.83–0.86 × worklets 0.10.x

### 库官方

- **F18** moti 安装文档：「Moti requires that you install `react-native-reanimated`. **Version 2 and 3 are both compatible.**」 —— <https://moti.fyi/installation>
- **F19** moti 首页标语：「**Powered by Reanimated 3**」 —— <https://moti.fyi/>
- **F20** Legend Motion README：「✨ **0 dependencies using the built-in Animated**」；Highlights 9 条无 a11y 项；无 New Architecture 提及 —— <https://github.com/LegendApp/legend-motion#readme>
- **F21** Legend Motion CHANGELOG（最新 2.5.0：「Fix: Type issues in the latest React Native versions」/「Fix: styled exports for latest Nativewind」/「Fix: update peerDependency for nativewind to support 4.x」） —— <https://github.com/LegendApp/legend-motion/blob/main/CHANGELOG.md>

### npm / GitHub 指标（2026-09-11 实测）

- **F22** `npm view moti`：latest `0.30.0`；`time.0.30.0 = 2025-01-29T15:16:12.794Z`；`time.modified = 2025-01-29T15:16:12.976Z`；`license MIT`；`dependencies {"framer-motion":"^6.5.1"}`；`peerDependencies {"react-native-reanimated":"*"}`（**无 react peer**）；`dist.unpackedSize = 778634` / `fileCount = 228`；maintainers = `fernandorojo` 单人；周下载 296,090
- **F23** `npm view framer-motion@6.5.1`：`time = 2022-07-14T09:03:44.198Z`；peer `react ">=16.8 || ^17.0.0 || ^18.0.0"` + `react-dom` 同范围（**非 optional**）；`dist.unpackedSize = 2063238` / `fileCount = 200`；deps `tslib` / `framesync@6.0.1` / `popmotion@11.0.3` / `hey-listen` / `@motionone/dom@10.12.0` / `style-value-types@5.0.0` / `@emotion/is-prop-valid@^0.8.2`
- **F24** `GET api.github.com/repos/nandorojo/moti`：`archived=false`；`pushed_at = 2025-03-11T20:26:04Z`；`open_issues_count = 44`（拆开 = **30 issues + 14 PRs**，Search API 实测）；stars 4548；`license MIT`。`commits?since=2025-09-11` → **0**
- **F25** moti PR #389「feat: upgrade to reanimated v4」：`state=open`、`merged=false`、created `2025-08-22T18:46:35Z`；正文「Added dependency on `react-native-worklets` (required by Reanimated v4)」 —— <https://github.com/nandorojo/moti/pull/389>
- **F26** moti PR #396「Migrate to Reanimated 4 with Expo 54 / RN 0.81 / React 19 compatibility」：`state=closed`、**`merged=false`**、closed `2026-03-03T07:52:29Z`；正文「Moti was pinned to Reanimated 3, framer-motion v6, and React 18. This blocks adoption on Expo 54 (RN 0.81 + React 19). framer-motion v6 crashes at runtime with React 19 (#383)」 —— <https://github.com/nandorojo/moti/pull/396>
- **F27** moti issue #391「Expo 54 and Reanimated 4.1.0 support」：open，created `2025-09-11`，16 条评论；维护者唯一回复停在 `2025-11-05` —— <https://github.com/nandorojo/moti/issues/391>
- **F28** moti issue #383「React 19 compatibility issue due to older framer-motion version」（open，`2025-07-03`，报 `Cannot read properties of null (reading 'useRef')`） —— <https://github.com/nandorojo/moti/issues/383>；#390（`tslib` 无法从 framer-motion 解析，Android bundling 失败） —— <https://github.com/nandorojo/moti/issues/390>；#397（`Cannot destructure property '__extends' of 'tslib.default'`，`2026-02-22`） —— <https://github.com/nandorojo/moti/issues/397>
- **F29** `npm view @legendapp/motion`：latest `2.5.3`，`time.2.5.3 = 2025-10-17T10:53:32.378Z`；`license MIT`；`dependencies {"@legendapp/tools":"2.0.1"}`；`peerDependencies {"react":">=16","react-native":"*","nativewind":">=4.0.0"}`；`dist.unpackedSize = 241489` / `fileCount = 99`；周下载 103,348。`@legendapp/tools@2.0.1` unpacked `36574` / 55 文件
- **F30** `GET api.github.com/repos/LegendApp/legend-motion`：`archived=false`；`pushed_at = 2025-10-17T10:53:37Z`；`open_issues_count = 10`（= 9 issues + 1 PR）；stars 451；`license MIT`。`commits?since=2025-09-11` → **21**（全部落在 2025-10-16/17）。搜 `new architecture OR fabric OR reanimated in:title,body` → `total_count = 0`
- **F31** legend-motion issue #23「react-native-reanimated dependency」（open，`2026-04-28`）：贴出传递链 `@legendapp/motion@2.5.3 → nativewind@4.2.3 → react-native-css-interop@0.2.3 → react-native-reanimated@4.3.0` —— <https://github.com/LegendApp/legend-motion/issues/23>
- **F32** `react-native-reanimated` 周下载 6,186,060（2026-09-04→09-10，`api.npmjs.org/downloads/point/last-week`）

### 本仓实测（2026-09-11，commit `9057d292c`，工作区有未提交改动：`apps/mobile/package.json` + `pnpm-lock.yaml`）

- **F33** 生产代码里 import `react-native-reanimated` 的文件 = **8**，全部在 `apps/mobile/src`（清单见 §2.1）；`contexts/**` / `packages/**` / `apps/web/**` = 0
- **F34** 重复样板量化：`withTiming` 2 处 · `withSpring`/`withDecay`/`withRepeat`/`withSequence`/`withDelay` 各 0 · `useAnimatedStyle` 6 处 · enter/exit builder 1 文件 4 个 · `Easing` 0 · `LayoutAnimation` 0 · NativeWind `animate-*` 0 · `vi.mock("react-native-reanimated")` **7 份手抄**（§2.3）
- **F35** `pnpm react-doctor`（`react-doctor@0.7.2`）：`Scanned 1278 files in 2.5s`；全量 **481 issues**（Security 1E/5W · Bugs 64W · Performance 6E/30W · a11y 32W · Maintainability 342W · Correctness 1W）；`Redundant manual memoization ×118 across 48 files`；输出中 `node_modules` 出现 **0 次**；`--score` 与 `--no-telemetry` 互斥
- **F36** `moti@0.30.0` 源码统计（`npm pack` 解包后 `src/`）：`useMemo` 21 · `useCallback` 3 · `React.memo` 2 · `forwardRef` 6 · `useRef` 14 · `useState` 6 · `useEffect` 13；`reduceMotion` 默认值在 `src/core/use-motify.ts:169`；framer-motion 的模块级 import 在 `src/core/motify.tsx:1` 与 `src/core/index.ts:2`
- **F37** `@legendapp/motion@2.5.3` 源码统计：`useMemo` 3 · `useCallback` 4 · `memo(` 0 · `forwardRef` 2；`reanimated` 0 命中；`setNativeProps`/`findNodeHandle`/`UIManager`/`requireNativeComponent` 0 命中；`useNativeDriver` 计算在 `src/createMotionComponent.tsx:195`
- **F38** 本仓 `node_modules/framer-motion/package.json` version = **12.42.0**（来自 `packages/uikit` 的 `motion@^12.40.0`）；`.npmrc` = `node-linker=hoisted`，无 `strict-peer-dependencies`
- **F39** `apps/mobile/src/ui/sheetHost.tsx`（242 行）零 reanimated import；开合动画全走 `@gorhom/bottom-sheet` 默认值
- **F40** SIGLA-634/635 的 crosshair 尚未实现：`ProbabilityChart.tsx:7` 是主动推迟的注释；`FundingRateChart.tsx` 对 `Animated`/`reanimated`/`Gesture` 0 命中

### 本仓内部裁决（引用原文出处）

- **F41** ADR-0035 决策 3「**行为原语按需、surgical 引入**」+ 两个落地件（`@gorhom/bottom-sheet` / `react-native-pager-view`）—— `docs/adr/0035-mobile-ui-bespoke-primitives-on-nativewind-no-component-kit.md`
- **F42** ADR-0121 决策 1（把判据从「是不是运行时包」改写成「**它把什么带进这个仓**」）· 决策 2 判据②（a11y 成本高到值得引，**逐字点名 reduce-motion**）· 判据⑥落③态的写法 —— `docs/adr/0121-...md`
- **F43** SIGLA-620 判据⑥ 三态措辞（§3.1 逐字引用）—— Linear SIGLA-620 结论 comment，2026-09-11T07:42Z
- **F44** ADR-0022（web 侧动画基建：uikit 单一 seam + `LazyMotion`/`m` + 根 `<MotionConfig reducedMotion="user">`；「若只为单个动画，**应当选零依赖 CSS**」）—— `docs/adr/0022-motion-as-site-wide-animation-infrastructure.md` + `apps/web/src/boot/AppRoot.tsx:247-261`
- **F45** ADR-0020（react-doctor = agent 时刻护栏、不进 CI、强制 `--no-telemetry`）—— `docs/adr/0020-react-doctor-as-agent-guardrail.md`
- **F46** ADR-0120 决策 2 把 crosshair 的实现范式写死为零新增依赖的 worklet 纯函数 + `useAnimatedProps` —— `docs/adr/0120-...md`，落地票 SIGLA-634 / SIGLA-635

---

## 8. 未验证 / 待实测

**性能类（本票零实测数字，按 SIGLA-606 证据标准一律标待实测）**

1. 🔴 **引 moti / legend-motion 后的包体积增量**——未测。可参照 SIGLA-609 的口径（`EXPO_ATLAS=1 npx expo export --platform ios --platform android`，Release，per-package 归因）。npm 的 `unpackedSize`（moti 778 KB + framer-motion 2.06 MB；legend-motion 241 KB + tools 37 KB）**是磁盘解包体积，不等于 Hermes 字节码增量**，不得当作结论使用。
2. 🔴 **帧率 / hitch 对比**（裸 Reanimated vs moti vs legend-motion 的 JS-线程回落）——未测。可用 `tooling/mobile-performance/` 的协议（原生触摸 → 首次可见像素、hitch 绑当时刷新率），但该 harness 当前跑不起来（SIGLA-609 §3 的三条阻塞，且驱动移植是 SIGLA-633）。
3. 🔴 **`@legendapp/motion` 的 `useNativeDriver=false` 路径在本仓交易页上的实际代价**——未测。源码逻辑已确认（§3.3），但「有多少常用动画会落到 false 分支」取决于具体接线，本票无接线。

**兼容性类**

4. 🔴 **moti@0.30.0 在本仓基线（RN 0.86.3 / React 19.2.3 / reanimated 4.5.1 / worklets 0.10.1）上的实际运行结果**——未实装、未跑。本票给出的是：官方兼容声明只到 Reanimated 3（F18/F19）、上游迁移 PR 未合（F25/F26）、大量用户报崩（F27）、framer-motion 6 × React 19 的 peer 越界（F23/F28）、`restDisplacementThreshold` 语义漂移（§3.2）。**「装上去会不会崩」本身没有本仓实测。**
5. 🔴 **`framer-motion` 6.x 与 12.x 在 `node-linker=hoisted` 扁平树里的实际解析布局**——未测。已知：根 `node_modules/framer-motion` = 12.42.0（F38）、moti 硬依赖 `^6.5.1`、本仓 `metro.config.js:53-103` 已为同类「一包两副本」问题写过两段 canonicalize。**解析结果与是否需要第三段 canonicalize，未验证。**
6. 🔴 **`@legendapp/motion@2.5.3` 在 New Architecture（RN 0.86.3 / Fabric）上的实际行为**——未测，且**上游零官方声明**（F20/F30）。源码侧只能确认它不用 `setNativeProps` / `findNodeHandle` / `UIManager`（F37），这是必要条件不是充分条件。
7. **`@legendapp/motion` 的官方文档正文未取到**（`legendapp.com/dev/motion` 与 `/open-source/motion` 均为 JS 渲染页，WebFetch 返回空）。本票对它的所有陈述来自 GitHub README / CHANGELOG / npm metadata / `npm pack` 解包源码，**没有一条来自官方文档站正文**。
8. **Reanimated CSS animations 的 web 支持面**：`supported-properties` 页给了三端列，但 CSS animations Overview 页**未单独声明平台支持矩阵**；本票未取到「CSS animations 在 web 上是否全量可用」的独立官方陈述。（对 mobile 壳不构成阻塞，但若日后 `apps/web` 也要吃这套 API 则需补查。）

**本仓代码面**

9. **TP/SL 面板的 4 个 enter/exit builder 未链 `.reduceMotion(...)`**（`PositionTpslSheetView.tsx:478-489`）——按 F12「默认即 `ReduceMotion.System`」推断它已生效，但**未在开启「减弱动效」的设备上实测**。
10. **本仓从未在设备上验证过 reduce-motion 行为**：全仓无相关测试、无 QA 记录；`agent-device` / `verify-mobile` 侧也无对应用例。
11. **`RoeSlider.tsx` 的 JS-线程逐帧 `runOnJS`（:31-32）**与 `PercentSlider` 的 UI-线程范式不一致——这是既存差异的事实记录，**是否构成实际卡顿未测**，也不在本票范围（与引不引动画库正交）。
12. **`moti/skeleton` 依赖的 linear-gradient**：SIGLA-618 已实测 `react-native-linear-gradient` 没有 Fabric 支持（feel-layer FINDINGS §6.1）；`expo-linear-gradient` 路径未在本票复核。

**判据面**

13. **判据⑤「可退出」的替换成本**对两个候选都只给了量级（§2.3 的调用点数），**没有做实际迁移演练**，成本数字未验证。
14. **若最终不引，需要的「复核触发条件」本票未拟**（票面第 5 条）——那属裁决产物，归 grilling 会话。本票只把可作触发条件的可观测量列在这里：moti 上游合并 PR #389 或发布支持 Reanimated 4 的新版本 · `@legendapp/motion` 出官方 New Architecture 声明 · 本仓 enter/exit 调用点或 `withTiming` 调用点显著增长 · Expo 矩阵开始收录任一候选 · `apps/web` 与 `apps/mobile` 需要共享动画语义（届时 ADR-0022 的 seam 模型与本题合流）。
