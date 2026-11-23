---
status: accepted
date: 2026-09-30
supersedes: []
amends:
  - 0119-mobile-bottom-nav-headless-tabs-height-is-a-design-constant
superseded_by: []
amended_by: []
codified_in: []
---

# ADR-0157: 原生底部导航交还系统 —— expo-router NativeTabs，iOS 26 Liquid Glass 由 `UITabBarController` 自带

状态：Accepted（2026-09-30，`/grill-with-docs` 会话产出；同日据 SIGLA-941 spike 实测由文末 Addendum 修订 §3 / §4 / §5）。**Supersedes [ADR-0119](./0119-mobile-bottom-nav-headless-tabs-height-is-a-design-constant.md)**（tab bar 自有 + 高度是设计常量）。§4 的四项「交给系统」以 spike 票取证为前提，取证不过的那一处按 §4 的回退口径收窄，不回到全局机制。

本决策只管 `apps/mobile` 底部导航条**由谁渲染**。文件路由、tab 拓扑、root-Stack overlay（ADR-0036）不变；「tab 屏不卸载、数据按需求挂接」（ADR-0130）是**必须保持**的壳内不变量，不是本 ADR 可以放弃的东西。

## 背景

目标是把底部导航改成 iOS 26 的 Liquid Glass 效果，裁决口径是**性能与体验优先，不背历史包袱**。

ADR-0119 的前提是「设计稿把 bar 的每一层都自定义了，所以自己渲染」。这个前提在 Liquid Glass 下反转：稿要的长相（浮岛胶囊 + 选中项玻璃 pill + 折射）**就是系统 `UITabBar` 在 iOS 26 的长相**。自绘只能逼近它，永远追不上：

- 玻璃折射、选中 pill 的流体融合、按压形变全在原生层跑；自绘方案（`expo-glass-effect` 的 `GlassView` 当底）玻璃本身是原生的，但 pill 的位移 / 融合 / 缩放要靠 Reanimated 驱动，JS 线程忙（行情 WS 高频推送）时抢帧。
- 滚动缩成小胶囊、玻璃随背后内容自动切明暗、VoiceOver / 动态字体 / 降低透明度、iOS 后续版本的样式演进——系统 bar 白拿，自绘每条都要自己追。

## 决策

### 1. 容器 = `expo-router` 的 NativeTabs

iOS 渲染为 `UITabBarController`，Android 渲染为 Material 3 `BottomNavigationView`，经 `react-native-screens`（`react-native-screens/experimental`）。

- SDK 57 上导入路径是 `expo-router/unstable-native-tabs`；**SDK 58 起转正为 `expo-router/native-tabs`**，官方文档写明的差异只有路径（<https://docs.expo.dev/router/advanced/native-tabs/>）。现在就在 57 上落地，路径改名随 SDK 58 升级票一并做。
- 不引第三方库：React Navigation 的 Native Bottom Tabs 与它**是同一套原生组件**，且官方自标 experimental（<https://reactnavigation.org/docs/native-bottom-tab-navigator/>）；`react-native-bottom-tabs` 能力是其子集。两者接 expo-router 文件路由都要额外 `withLayoutContext` 胶水，零收益。

### 2. 平台降级交给系统

| 平台 | 表现 |
| --- | --- |
| iOS 26+ | Liquid Glass 浮岛 tab bar |
| iOS 16.4 ~ 18 | 系统经典 tab bar（不再是我们的 86% 画布色 + blur） |
| Android | Material 3 底部导航：实心底 + 选中指示器胶囊 + ripple，无玻璃；**上限 5 格** |

只维护一套容器。不为老 iOS / Android 保留自绘 bar（两套容器 ⇒ 路由、testID、回顶、留白全双份）；不把 deployment target 提到 26。

### 3. 外观：品牌只留在选中态

> **（「品牌青」与 `hidden` 已被文末 2026-09-30 Addendum 修订：选中交给系统 pill；`hidden` 只准常量。）**

- **图标**：现有 `NavIcons` 的 SVG 导出为 template 资源——iOS 用 PDF 矢量 + `renderingMode: "template"`，Android 用 **vector drawable**（官方文档：Android 上图片图标一律按原色渲染，只有 drawable 能被系统着色）。不换 SF Symbols：品牌图标属稿的结构轴（ADR-0061 Axis I）。`NavIcons.tsx` 的 SVG 渲染路径删除。
- **色**：选中 = 品牌青（iOS `tintColor`；Android `selectedIconColor` + `indicatorColor` 取 accent 低透明度）；未选中 = 系统默认，让玻璃按背后内容自己适配明暗；Android 底色 = `bg` token。标签字号 / 字重交给系统，不再逐像素还原稿（Axis II 让位平台）。
- **`minimizeBehavior: "never"`**：交易 App 在 Markets / Trade 间高频切换，缩成小胶囊后每次切换多一击。回退成本为零（一行配置）。
- 隐藏 tab 用原生 `hidden`，取代 `HIDDEN_TABS` 的「不渲染 trigger ⇒ 连路由一起停」。

### 4. 留白、回顶交给系统；取证不过的只在那一处收窄

> **（留白、回顶、testID 三行已被文末 2026-09-30 Addendum 修订：全部 tab 屏自补 inset；注册表保留改由 `tabPress` 触发；Maestro flow 须改。）**

| 现有机制 | 去向 | spike 须证 |
| --- | --- | --- |
| `TabBarSpacer` + `TAB_BAR_CONTENT_HEIGHT` + DEV 高度断言（ADR-0119 §2/§3） | **删除**。iOS 由 `contentInsetAdjustmentBehavior` 自动补 inset，Android 系统 bar 直接扣内容区。官方文档明写「无法测量 tab bar 高度」——常量本身就不再有真值可对 | 官方只保证「屏内**第一个** ScrollView」自动补 inset。FlashList v2（ADR-0124）、嵌套 swipe-tabs（ADR-0144）、sheet 内列表逐类实测；吃不到的那处用 `disableAutomaticContentInsets` + safe-area 自补 |
| `tabScrollToTop` 注册表（SIGLA-605） | **目标删除**，二次点击回顶交给系统 | 官方写明 FlatList 不支持系统回顶，FlashList 未提及。列表屏拿不到 ⇒ 注册表保留但**收窄到只服务列表屏** |
| `tab-*` testID | `tabBarItemTestID` 原样保留，Maestro flow 不改 | Maestro 在 iOS / Android 能否点中原生 tab item |
| 非激活屏 `display:none` + `activityState 0` 不卸载 | 必须保持（ADR-0130 壳内不变量） | NativeTabs 下非激活屏仍挂载、`useIsFocused` 语义不变、ADR-0115 / 0130 的订阅闸照常 detach |

`TradePositionsScrollIntent`（SIGLA-786）与 bar 无关，原样保留。`expo-blur` 仅 `TabBar.tsx` 一处消费，随之移出依赖；`expo-glass-effect` 不直接声明（NativeTabs 不需要它）。ADR-0119 §5 禁 `@react-navigation/bottom-tabs` 的 lint 规则保留。

### 5. 首要风险：App 内主题与系统主题错位

> **（本节前提不成立，已被文末 2026-09-30 Addendum 删除。）**

主题是自家 store（SIGLA-520，NativeWind `colorScheme` 在生产是死链），**没有**写回 iOS 的 `overrideUserInterfaceStyle`。原生玻璃跟的是 trait collection ⇒ App 设 Dark、系统 Light 时玻璃很可能渲成浅色。spike 第一项取证；若成立，把 resolved theme 同步到窗口的 `overrideUserInterfaceStyle`（受益的不止 tab bar，所有原生组件的明暗都跟着对齐）。

## 被否的替代

**B：保留 headless Tabs，底换 `GlassView`（`UIGlassEffect`）。** 改动小、JSX 自由度与 ADR-0119 全保留。否决：选中 pill 的流体动画、滚动缩小要用 Reanimated + `GlassContainer` 自拼，手感永远差系统一截，iOS 改玻璃样式也要自己追——在「性能与体验优先」口径下是折中而非最佳实践。若将来产品要求非系统长相（自定义标签字重、中间凸起交易键、tab 内放 JSX），这是回退方向。

**Skia shader 模拟折射。** 全 JS/GPU 自绘，性能最差、与系统玻璃长相不一致。

**Android 自绘浮岛胶囊模仿 iOS 26。** 无真玻璃，四不像，且不如原生快。平台约定优先于跨平台长相统一。

**先升 SDK 58 再做，拿稳定路径。** 升 SDK 是独立的大范围工作；57→58 对本特性只差一行 import 路径。

**第三方库（React Navigation Native Bottom Tabs / `react-native-bottom-tabs`）。** 见 §1。

## 后果

- 删：`TabBar.tsx`、`TabBarButton.tsx`（含测试）、`NavIcons.tsx` 的 SVG 路径、`tabBarMetrics.ts`、`TabBarSpacer.tsx` 与其 17 处消费点；`tabScrollToTop` 视 spike 删或收窄（16 处消费点）；`expo-blur` 依赖。
- 增：图标资源（iOS PDF、Android vector drawable）；`TabsLayout.tsx` 改写为 NativeTabs。
- ADR-0119 标 Superseded。ADR-0119 §4 的 `resetOnFocus={false}` 语义随容器消失，由 spike 核 NativeTabs 切 tab 不重置栈（今天 tab 都是叶子路由，无可见差异）。
- 领域术语零新增——壳的渲染归属决策，任何 `CONTEXT.md` 都不动。
- ⚠️ 签名 / 交易路径不受影响，但 tab 容器变动会动到 10 个引用 `tab-*` 的 Maestro flow 的前置导航，两壳之一的 mobile 需全量跑一遍。

## 落地票

- SIGLA-941 spike（取证 §4 四项 + §5 主题错位 + Android 返回键 + iOS 18 滚动到边缘变透明是否要 `disableTransparentOnScrollEdge`），产出 `FINDINGS.md`
- SIGLA-942 迁移到 NativeTabs（容器 + 图标资源 + 配色 + `hidden` + testID），blocked-by spike
- SIGLA-943 清理留白 / 回顶 / `expo-blur`，两平台截图 + Maestro 全量，blocked-by 迁移

## Addendum（2026-09-30）：spike 取证修订 §3 / §4 / §5

- 状态：Accepted
- 触发：[SIGLA-941](https://linear.app/forsigner/issue/SIGLA-941) spike 在 iPhone 17 simulator（iOS 26.5）实测，证据在原型分支 `spike/SIGLA-941-native-tabs` 的 `.scratch/mobile-native-tabs/FINDINGS.md`（含截图）
- 影响：修订 §3 的配色与 `hidden`、§4 表格的三行（留白、回顶、testID）、§5 整节；§1、§2 与「被否的替代」不动。容器仍是 NativeTabs，方向不变

### 背景

§4 的「交给系统」和 §5 的风险都是在没有实测时写的。spike 实测后，有三处与假设相反：

1. **系统自动 inset 与二次点击回顶对本仓的 tab 屏都不生效。** 两者都只处理「首个子视图链」上的 ScrollView：react-native-screens 沿 `subviews[0]` 一路往下找（`RNSScrollViewFinder.mm`，inset 走 `RNSTabsScreenComponentView.mm` 的 `overrideScrollViewBehaviorInFirstDescendantChainIfNeeded`，回顶走 `RNSTabsScreenViewController.mm` 的 `findContentScrollView`）。本仓的 tab 屏外面包着 `ScreenDemandBoundary`、错误边界、pager、头部 View，主滚动容器都不在这条链上。实测 Markets（`SwipePager` 里的 FlashList）、Trade（`FormScrollView`）、Account（ScrollView）三屏：滚到底末行都被玻璃 bar 压住，再点一次 tab 都不回顶。
2. **iOS 26 上 `tabBarItemTestID` 不进 a11y 树。** react-native-screens 把它写到 `UITabBarItem.accessibilityIdentifier`，但新 tab bar 的按钮视图上看不到 identifier，Maestro 的 `tapOn: {id: "tab-*"}` 报 `Element not found`；按文字 label 能点中。
3. **§5 的前提不成立。** `themeRuntime.ts` 冷启与每次改偏好都会调 `Appearance.setColorScheme`，RN 原生侧对所有 window 写 `overrideUserInterfaceStyle`（`RCTAppearance.mm`）。四种「系统 × App」明暗组合下，玻璃 bar 都跟 App 主题走。

另有两条 §3 / ADR-0130 相关的事实：

- **tab 屏在冷启时全部挂载**，官方文档写明不可改（"All tab screens in native tabs render eagerly … cannot be changed"）。`ScreenDemandBoundary` 照常把非当前屏压成 `IDLE`，实测切 tab 零卸载、focus 与 demand 语义不变。
- **运行时改变 trigger 集合（例如切换 `hidden`）会让整棵 tab 树重新挂载**：实测每切一次，4 个 tab 屏全部 unmount 再 mount。

### 决策

1. **§4 留白：全部 tab 屏关闭自动 inset，统一自补。** 每个 `NativeTabs.Trigger` 设 `disableAutomaticContentInsets`；留白取 `useSafeAreaInsets().bottom`。NativeTabs 给每个 tab 屏包了一层新的 `SafeAreaProvider`，其中的 `insets.bottom` 已经含 bar 高（实测 83 = 34 home indicator + 49 bar），**不需要也不再有**任何高度常量。`TabBarSpacer` 保留为消费点的统一入口，内部改为只取 `insets.bottom`。不按屏逐个判断「哪个容器恰好在第一条链上」：那依赖视图树结构，任何一次包一层 View 都会让它静默失效。
2. **§4 回顶：`tabScrollToTop` 注册表保留，触发口改为 `tabPress`。** 目标 tab 已是当前 tab 时，由 `screenListeners.tabPress` 调注册表；各 Trigger 设 `disableScrollToTop`，避免某屏将来恰好落在链上时系统与 JS 各滚一次。§4 与「后果」里「目标删除」的说法作废。
3. **§4 testID：「Maestro flow 不改」不成立。** 迁移票须先定 tab 的定位方案，再动 10 个引用 `tab-*` 的 flow。`tabBarItemTestID` 照写（Android 与后续 iOS 版本可能生效），但不能作为 iOS 26 上唯一的定位手段。
4. **§5 删除。** 不加任何主题同步代码，也不用 react-native-screens 的 `experimental_userInterfaceStyle`（实测与不用无差别）。`RootLayout` 已按 palette 接好 `ThemeProvider`，官方针对 iOS 26 切主题闪烁的建议已满足。
5. **§3 选中色：接受系统 pill，不另设品牌色。** ADR-0118 之后 accent 是中性色（dark `#f2f2f2` / light `#1f1f1f`），§3 写的「品牌青」已不存在。`tintColor` 取 accent，选中与未选中的区分交给系统（iOS 26 的选中 pill、Android 的 indicator）。iOS 18 与 Android 上区分度是否足够，由迁移票实测把关。
6. **§3 `hidden` 只准是常量。** 不得把 `hidden` 接到 feature flag、登录态这类运行时值上：一次切换就是整棵 tab 树冷启，还会丢滚动位置与输入态，正是 ADR-0130 决策 3 禁止的后果。`hidden` 的 tab 任何方式都导航不到（官方写明，实测 `router.push` 静默无反应），与原 `HIDDEN_TABS` 等价。
7. **与 ADR-0130 的交界：** tab 屏由「lazy 但不卸载」变为「eager 且不卸载」。不变量「屏常驻、失焦只断数据」照旧成立；冷启多挂的 3 棵树只靠 demand 闸保证不订阅数据，冷启耗时差由迁移票用 `render-block-smoke` 量出。

### 后果

- [SIGLA-942](https://linear.app/forsigner/issue/SIGLA-942) 的验收加上：Android 全部项（返回键、图标着色、`tab-*` 定位、inset）与 iOS 18 滚到内容边缘 bar 变透明（决定是否保留 `disableTransparentOnScrollEdge`）。spike 本机没有 Android emulator 与 iOS 18 runtime，这两块只有静态结论。Android 图标着色有一处冲突要实测裁决：官方文档说图片图标按原色渲染，react-native-screens 却对所有图标设了 `itemIconTintList`。
- [SIGLA-943](https://linear.app/forsigner/issue/SIGLA-943)：「删 `tabScrollToTop`」改为「换触发口」；「删 `TabBarSpacer`」改为「改成只取 `insets.bottom`」，`tabBarMetrics.ts` 与 DEV 高度断言照删。`TabBarSpacer` 若被 root Stack 下的 overlay 屏复用（那里 `insets.bottom` 只有 34），须逐处核对。
- 代码与测试都不因本 Addendum 立即改变，落地随 942 / 943。
