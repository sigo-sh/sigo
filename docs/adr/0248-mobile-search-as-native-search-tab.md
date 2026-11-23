---
status: accepted
date: 2026-11-07
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 0248. mobile 搜索做成原生搜索 tab：系统出搜索框与键盘，不再「占格 tab + push 搜索页」

Date: 2026-11-07

## Status

Accepted（2026-11-07，大佬拍板「要」，口径「追求极致的用户体验，不考虑历史负担」）。推翻 SIGLA-2081 落地时的搜索钮结构（`role="search"` + `disabled` 占格 tab，按下 JS `router.push("/search")` 打开 root Stack 的整屏搜索页）；SIGLA-2080 的搜索内容（空态 / 分组结果 / Ask Bot / Browse all）与 SIGLA-2083 的 Trade 选币 sheet（`entry="trade"`）不变。[ADR-0157](./0157-mobile-bottom-nav-system-native-tabs-liquid-glass.md) 其余决策不变。

## Context

大佬实测：点底栏搜索钮后，搜索框和键盘要等搜索页出来才弹。iPhone 17 / iOS 27.0 模拟器录屏逐帧量（`simctl recordVideo` + 帧差，6 次）：

| 旧实现 | 页面开始变化 → 键盘开始弹 | → 键盘到位 |
|---|---|---|
| 热态中位数 | 583ms | 约 960ms |
| 首次打开 | 705ms | 约 1080ms |

拆开看：fade 转场约 460ms；fade 结束后约 120ms（首次约 290ms）`autoFocus` 才生效；键盘动画约 375ms（系统）。列表渲染不是瓶颈（fade 第一帧列表已在）。点下到页面开始变化那段（`tabPress` 过 JS → push）录屏量不到，未计入。

结构上的问题：搜索框是 RN 自绘输入栏，焦点要等 push 页挂上窗口、转场走完；而 iOS 26 起系统本来就有这种搜索 tab。

Apple HIG（[Search fields](https://developer.apple.com/design/human-interface-guidelines/search-fields)）把搜索 tab 分两种样式，我们底栏右侧独立的玻璃圆钮正是其中的 **button appearance**：

> Tapping the search tab brings focus to the search field and displays the keyboard.
>
> Choose the button appearance to help people quickly find what they need. When someone interacts with this style of search tab, the keyboard immediately appears with the search field above it, ready to begin the search. This approach provides a more transient experience that brings people directly back to their previous tab after they exit search …

UIKit 对应 [`UISearchTab.automaticallyActivatesSearch`](https://developer.apple.com/documentation/uikit/uisearchtab/automaticallyactivatessearch)：

> When this property is set to `YES`, the search field will be activated when the tab is selected. Moreover, when search is cancelled, the previously selected tab in the tab bar will be restored and selected.

旧结构还违反 [Tab bars](https://developer.apple.com/design/human-interface-guidelines/tab-bars) 的「Don't disable or hide tab bar buttons」。

spike（`spike/native-search-tab`，不合入）在同一台模拟器验证 expo-router `NativeTabs` 的 `role="search"` + tab 内嵌套 Stack 的原生搜索栏：点下即激活、搜索栏在底部贴键盘、取消回到进来前的 tab（Bot / Trade 各验一次）、输入驱动 RN 列表，全部成立。时延（同法，6 次）：

| 原生搜索 tab | 页面开始变化 → 键盘开始弹 | → 键盘到位 |
|---|---|---|
| 热态中位数 | 约 182ms | 约 550ms |
| 首次打开 | 283ms | 633ms |

键盘到位快约 410ms；剩下的大头是系统键盘动画本身。

## Decision

### 1. 搜索是真 tab，系统出搜索框与键盘

- 路由 `app/(tabs)/search/`（`_layout` = `TabStackLayout`，`index` = `MarketSearchScreen`），URL 仍是 `/search`，深链 `sigla://search` 与旧 `/markets` 重定向不变。删除 root Stack 的 `/search` push 页、占格路由 `search-tab` 与 `SearchTabPlaceholder`。
- `NativeTabs.Trigger name="search" role="search"`：不 `disabled`、不开 `disableAutomaticSearchActivation`（开了还会让 iOS 27 失去独立摆放）、不关自动 content inset（列表要让开系统摆的搜索栏与键盘）。`tabPress` 不再拦截搜索。
- 搜索框 = 屏导航栏上的原生搜索栏（`UISearchController`）。经 `src/ui` 的 `Header` 新增的 `search` prop 发出 `headerSearchBarOptions`，屏内不直接 import `Stack.SearchBar`，原生导航栏仍只有 `Header` 一个配置口。
- 激活 / 取消回上一个 tab 全归系统，本仓零接线。旧稿「✕ 回上一个 tab」由系统取消行为承担，语义一致。

### 2. 屏与列表

- `MarketSearchScreen`：`Screen underHeader` + `Header title="Search" large search={…}`，`query` 由搜索栏 `onChangeText` 喂给 `MarketSearch entry="tab" query`。屏照旧包 `ScreenDemandBoundary`，作为 tab 常驻不卸载、失焦只断数据（ADR-0130），二次进入连 mount 都省。
- `MarketSearch entry="tab"` 只出列表：`FlashList` + `contentInsetAdjustmentBehavior="automatic"` + `ContentScrollAnchor`（大标题 / 搜索栏跟踪滚动）。删掉自绘输入栏、`KeyboardAvoidingView`、✕ 键。键盘遮住列表尾部时靠 `keyboardDismissMode="on-drag"` 收起，与系统 App 一致。
- 激活搜索时系统收起导航栏，大标题「Search」随之隐去：跟系统，不设 `hideNavigationBar={false}`。
- `entry="trade"`（选币 sheet）不动：仍是 `SearchField` + `SheetFlashList`，不自动弹键盘。

### 3. Android

无 search 角色：底栏末格普通「Search」tab，原生搜索栏 `autoFocus`（react-native-screens 该 prop 只 Android 生效）。tab 常驻，`autoFocus` 只在首次挂载触发，再次进入不自动弹键盘——Material 惯例可接受，本轮不另接焦点。

## Consequences

- 点搜索到键盘到位约 960ms → 550ms（热态），首次约 1080ms → 630ms。
- `react-native-keyboard-controller` 的接线点从四处回到三处（统一搜索 tab 入口那处删除）。
- 搜索栏没有 `testID`（`SearchBarProps` 不收）：自动化按 a11y 角色 / placeholder 定位。存量 Maestro flow 只用到选币 sheet 的 `market-search-input`，不受影响。
- 依赖 iOS 26.1+ 的 `UISearchTab`；更早的 iOS 上 `role="search"` 不是系统搜索 tab，预期退化为普通 tab + 导航栏搜索栏（未实测）。
- 复核条件：expo-router / react-native-screens 升级后，重量一次「点下 → 键盘」并核对取消回 tab 仍成立。
