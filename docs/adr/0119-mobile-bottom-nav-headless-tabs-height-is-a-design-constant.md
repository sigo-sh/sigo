---
status: accepted
date: 2026-09-11
supersedes: []
amends:
  - 0036-mobile-routing-expo-router-tabs-and-store-driven-active-market
superseded_by: []
amended_by:
  - 0157-mobile-bottom-nav-system-native-tabs-liquid-glass
codified_in: []
---

# ADR-0119: 原生底部导航自有 —— `expo-router/ui` headless Tabs，bar 高度是设计常量而非 measure 值

🔴 **Superseded by [ADR-0157](./0157-mobile-bottom-nav-system-native-tabs-liquid-glass.md)**（2026-09-30）。底部导航改由 expo-router NativeTabs（系统 `UITabBarController` / Material `BottomNavigationView`）渲染，以拿到 iOS 26 Liquid Glass。本文的 §1（自有 bar）· §2 / §3（高度设计常量与两个术语）· §4（`reset` 显式覆盖）随容器一并失效；**仍然有效的是 §5**（lint 禁 `@react-navigation/bottom-tabs`）与「tab 屏不卸载」这一被 ADR-0130 抬成壳内不变量的行为。

状态：Accepted（2026-09-11，`/grill-with-docs` 会话产出）。修订 [ADR-0036](./0036-mobile-routing-expo-router-tabs-and-store-driven-active-market.md) §1「Router = Expo Router（file-based）」中关于 **tab 容器**的那一层——文件路由、5-tab 拓扑、root-Stack overlay、store 驱动 active-market 全部不变，变的只有「谁来渲染那条 bar」。

本决策只管 `apps/mobile` 底部导航条的**渲染归属与尺寸真相源**。页内 tab（LineTabs 之类）、路由拓扑、深链配置不在范围内。

## 背景：容器只剩两件事在提供，其余每一层都被覆盖

`src/screens/navigation/TabsLayout.tsx` 用 `expo-router` 的 `Tabs`（其底座是 `@react-navigation/bottom-tabs`），但设计稿把这条 bar 的每一层都自定义了，于是三处都在跟容器较劲：

| 覆盖点 | 为什么 | 形态 |
| --- | --- | --- |
| `tabBarLabel` | 稿 `ui.jsx:213` 要求激活/未激活切 700/500 字重，而 `tabBarLabelStyle` 是静态的、拿不到 `focused` | 一个**返回组件的工厂函数**塞进配置对象 |
| `tabBarBackground` | 稿 `ui.jsx:171-176` 的毛玻璃底（画布色 86% + blur 18px saturate 160%） | 一个**渲染回调**塞进配置对象 |
| `tabBarStyle` | absolute 浮层 + 透明底，内容要能滚到 bar 下方 | 样式字面量 + 显式 `height` |

容器实际还在提供的只剩两样：**路由状态**与**按钮排布**。而 `expo-router@6.0.24` 已经以 stable 一方 API 把这两样单独给了出来——`expo-router/ui`（注意包内并列的 `unstable-native-tabs.js` 才是实验档，`ui.js` 不带 `unstable` 前缀）。

### 起票时的两条理由，实测后塌掉一条半

原始盘点（SIGLA-602 / SIGLA-603）把迁移动机写成「消除 phantom dep」+「消除高度双真相源」。逐条核下来：

- **phantom dep 不是本仓的运行时风险。** `.npmrc` 声明 `node-linker=hoisted`（注释写明是为了 EAS Build 云端干净 install 能解析传递依赖）。`@react-navigation/bottom-tabs` 平铺在根 `node_modules`，`require.resolve` 从 `apps/mobile` 直接命中、天然单例。原票里「pnpm 严格树下你那份和 expo-router 提的那份读到不同 Context provider」的论证在本仓**不成立**。
- **「高度双真相源」不存在。** `TabsLayout.tsx` 的 `tabBarStyle.height` 读的就是 `useTabBarHeight()`，和 `TabBarSpacer` 同一处出处。SIGLA-602 描述的「`tabBarStyle.height` 与常量必须人工同步」在当前代码里已经不是事实。
- **迁移也不消除 React Navigation。** `@react-navigation/native@7.3.3` 是 `apps/mobile` 的**显式**依赖，`useIsFocused` / `ThemeProvider` 用在 6 处生产代码；`expo-router/ui` 自身也 import 它。能消除的只有 `bottom-tabs` 这一个包的**引用**，包本身仍是 `expo-router` 的 dependency，仍在 `node_modules` 里。

所以迁移的理由必须重述——见下。

## 决策

### 1. tab bar 自有，走 `expo-router/ui` headless Tabs

理由**不是** phantom dep，也不是高度真相源，而是：**这条 bar 的渲染逻辑现在住在配置对象里**。租一个你在每一层都要覆盖的容器，收益为负——`tabBarLabel` 是返回组件的工厂、`tabBarBackground` 是回调、`screenOptions` 是一大块被覆盖项的清单。换成 `Tabs` / `TabSlot` / `TabList` / `TabTrigger` 后，bar 就是一棵普通 JSX 树，`focused` 是普通变量，BlurView 是普通背景层。

行为等价性在迁移前已由源码静态确认（`node_modules/expo-router/build/ui/`），不是「据文档应该」：

| 行为 | headless 下的事实 | 与现状 |
| --- | --- | --- |
| 非激活 tab 的挂载策略 | `defaultTabsSlotRender` 默认 `lazy = true`；非激活屏渲染为 `display: 'none'` + `activityState={0}`，**保持挂载不卸载** | 等价 |
| focus 语义 | `TabSlot` 走同一棵 navigation 树，`useIsFocused` 不变 | 等价，[ADR-0115](./0115-trading-runtime-independent-of-display-scheduling.md) 的订阅闸不受影响 |
| testID 锚点 | `TabTrigger extends PressableProps`，`testID` 经 `asChild` 透传 | 等价，11 条引用 `tab-*` 的 Maestro flow 断言不改 |
| 切 tab 转场 | headless 无转场动画（`TabSlot` 直接换 `ScreenContainer` 子节点） | 等价，bottom-tabs 默认亦无 |
| 二次点击回栈 | `TabTrigger.reset` 默认 `'onFocus'`，与 bottom-tabs 的「不 reset」**不同** | 见 §4 |

### 2. bar 高度是设计常量，不是 measure 值；常量靠 DEV 断言可证伪

保留 `TAB_BAR_CONTENT_HEIGHT = 56`。**不**改成 `onLayout` measure + Context 发布。

measure 的代价是首帧：`onLayout` 在第一帧之后才回调，13 个挂 `TabBarSpacer` 的滚动容器在首帧全部少一截、第二帧跳一下。而 bar 高度不随字号、不随 orientation、不随内容变化——它是**设计契约**，不是运行时量。用运行时不确定性去换一个静态事实，是净亏。

不留债的做法不是 measure，是**让常量可证伪**：`TabBar` 挂 DEV-only `onLayout`，实测高度 ≠ `TAB_BAR_CONTENT_HEIGHT + insets.bottom` 时 `console.warn`。生产零开销，改稿忘同步当场报。

bar 自身的高度**显式**写 `height: TAB_BAR_CONTENT_HEIGHT + insets.bottom`，不靠 `paddingBottom` + 内容自然撑——单一出处，零推导。

### 3. 术语：「tab bar 高度」拆成两个词，`useTabBarHeight` 改名

原来三义混用（bar 自身高 / bar 盖住内容的段 / 传给 `tabBarStyle.height` 的值）。第三义在 headless 下自然消失——bar 就是个 `View`。剩两义钉死：

| 术语 | 含义 | 载体 |
| --- | --- | --- |
| tab bar **content** height | bar 自身，不含安全区 = 56 | `TAB_BAR_CONTENT_HEIGHT`（不变） |
| tab bar **overlay** height | bar 实际盖住内容的那段 = 56 + `insets.bottom` | `useTabBarOverlayHeight()`（由 `useTabBarHeight` 改名） |

改名理由：`useTabBarHeight` 这个名字每次读都要回实现确认含不含安全区，13 个消费点长期反复确认的成本高于一次改名。

### 4. `TabTrigger.reset` 显式写 `"never"`；「二次点击回顶」是新功能，不在此列

`TabTrigger` 的默认值是 `reset = 'onFocus'`，bottom-tabs 默认不 reset。当前 5 个 tab 都是叶子路由（`bot` / `chart` / `market/[coin]` 等 overlay 住在 tabs 之外，见 ADR-0036 §2），所以默认值今天造不成可见差异——但不显式覆盖，就是给「以后谁加嵌套栈时静默变行为」埋雷。显式 `reset="never"` + 注释。

iOS HIG 的「二次点击激活 tab 回到内容顶部」是**当前 App 没有的新功能**，单开票，不由本次迁移顺手做。

### 5. 护栏从一次性 grep 升级为常驻 lint

`apps/mobile` 的 ESLint 加 `no-restricted-imports` 禁 `@react-navigation/bottom-tabs`。`@react-navigation/native` 不禁——它是显式依赖且有 6 处正当用法。

「验收时 grep 一次」只在验收那天成立；lint 规则永久成立。这是两者的全部区别。

## 被否的替代

**D：彻底租用——把 `@react-navigation/bottom-tabs` 显式写进 `apps/mobile/package.json`，改用官方 `useBottomTabBarHeight()`。** 起票时它的代价被写成「pnpm 严格树下的单例风险」，实测后那条不成立（见背景），D 的真实代价只剩「多一行声明 + `npx expo install` 钉版本」——成本比原以为的低得多。否决理由因此换成了另一条：D 解决的是**声明缺失**，而三个覆盖点一个都不会消失。付出版本对齐的长期维护，换回来的仍是一个每层都被覆盖的容器。

**改成 measure 出的高度。** 见 §2。它把一个静态设计事实换成首帧不确定性，且 13 个消费点同时受影响。

**顺手把 `useIsFocused` 也换成 expo-router 的等价物，追求真·脱离 React Navigation。** 否决：`@react-navigation/native` 是显式依赖，不存在 phantom 问题；focus 语义要逐处核对（[ADR-0115](./0115-trading-runtime-independent-of-display-scheduling.md) 的订阅闸挂在它上面），风险面凭空扩大，且不是被要求的事。

**保留 SIGLA-602 作为独立 spike 票。** 否决：该票六项待测里，第 1（`reset` 语义）、2（lazy / 卸载）、4（testID）、6（转场）已由 `node_modules/expo-router/build/ui/*.js` 的源码给出确定结论，第 5（首帧 measure）被 §2 取消。只剩 a11y 朗读合并与 lazy 的 WS 取证——那是迁移分支上顺手的事，不值得一张票加一条不合并的分支。

**只改代码注释不落 ADR。** 否决：`tabBarMetrics.ts` 现有注释把「不用 `useBottomTabBarHeight()`」的理由写成 phantom dep，而那个理由在 hoisted 下是错的。注释里的错误前提正是后人会照着继续推理的东西。

## 后果

- `TabsLayout.tsx` 的 `screenOptions` 整块、5 个 `Tabs.Screen` 配置块、`tabBarLabel` 工厂、`tabBarBackground` 回调全部删除；新增 `src/screens/navigation/TabBar.tsx`（整条 bar）+ `TabBarButton.tsx`，`NAV_ITEMS` 提为数据表由 `.map()` 生成 5 个 trigger。
- a11y 从容器白送变成自己写全：`TabBarButton` 上 `accessible` + `accessibilityRole="tab"` + `accessibilityState={{ selected }}` + `accessibilityLabel={title}`；内部 `Text` 保留 `accessible={false}`（理由同现状：压掉 VoiceOver 重复朗读，并防止 Maestro 在任意 tab 上断言到「Markets」这类文案而假绿）。
- 包法有硬约束：`parseTriggersFromChildren` 只认 `TabList` 下的 `TabTrigger` 本体（Fragment 与数组会展平，**自定义组件不穿透**），所以自渲按钮必须 `<TabTrigger asChild>` 包一层。
- `tabBarMetrics.ts` / `TabBarSpacer.tsx` 留在 `platform/navigation`（跨屏常量与 hook），只改名；bar 的 JSX 住 `screens/navigation`。13 个消费点行为不变。
- `apps/mobile` 的 ESLint 新增一条 `no-restricted-imports`。
- 领域术语零新增——这是壳的渲染归属决策，不是领域决策，任何 `contexts/*/CONTEXT.md` 都不动。

## 落地票

- **SIGLA-603** 本次迁移（标题与正文按本 ADR 重写：卖点从「消除 phantom dep 与高度双真相源」换成「tab bar 从配置对象回归 JSX」）
- **SIGLA-602** spike 票 `Canceled`，已得结论迁入 SIGLA-603，两项待取证并入其 AC
- **二次点击回顶** 单开票，见 SIGLA-603 正文引用
