---
status: accepted
date: 2026-09-25
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# ADR-0144: 横滑 tab 分两种版式；装进满屏 sheet 时宿主让出 body 手势

状态：Accepted（2026-09-25，[SIGLA-865](https://linear.app/forsigner/issue/SIGLA-865)）。

> ⚠️ **「装进满屏 sheet 时宿主让出 body 手势」一半已被 [ADR-0175](./0175-mobile-sheets-native-true-sheet-single-host.md) 取代**（2026-10-16）：sheet 底座换原生后 pager 与 sheet 下拉由系统仲裁，`contentPanThresholds` 方向门限删除；实测斜滑 5°~60° 归 sheet 拖动并回弹、不误关，约 80° 翻页（大佬裁定接受）。两种横滑版式的决策不变。
>
> ⚠️ **ADR-0176 订正**（2026-10-16）：上条已被 [ADR-0176](./0176-mobile-sheets-back-to-gorhom-with-public-config-fixes.md) 撤回——底座回到 gorhom，`contentPanThresholds` 方向门限恢复（市场选择器 `{ activeOffsetY: [-12, 12], failOffsetX: [-8, 8] }`，34°~50° 死区、≤30° 归 sheet），本 ADR 原决策重新生效。

承 [ADR-0121](./0121-mobile-component-layer-rn-primitives-as-behavior-source-no-rnr-registry.md)「第三方行为原语」一条（`react-native-pager-view` 的准入不变，不新增依赖）；取代 `SwipeTabs.tsx` 文件头原有的那句「市场类型、列表筛选器那种切整屏语义的 tab 不进来」。与 [ADR-0063](./0063-mobile-sheets-imperative-bottomsheetmodal-single-host.md)（sheet 单槽宿主）、[ADR-0124](./0124-mobile-list-layer-flashlist-v2-as-single-virtualization-primitive.md)（FlashList v2 单门）配套。

## 背景

交易页持仓区的 tab 从 SIGLA-604 起就能左右滑切换（`SwipeTabs` = `LineTabs` 作头 + `react-native-pager-view` 作身）。市场选择器 sheet 的一级 tab 只能点，手势一致性缺口。

`SwipeTabs` 当时明确把这一类排除在外，写在文件头：「只给同级面板用；市场类型、列表筛选器那种切整屏语义的 tab 不进来，横滑会和列表手势与语义都打架」。复查后这句话**把两件事混成了一件**：

1. **真限制**：`SwipeTabs` 按**实测页高**在相邻两页之间插值（`pageHeightAtPosition`），而虚拟化列表没有自然高度，喂不出这个值。这一条只约束该版式。
2. **待验的猜测**：「横滑会和列表手势打架」。持仓区恰好绕开了它——那边 pager 内部**零滚动容器**，唯一的纵向滚动在 pager 外面（`PerpsTradeSurface` 的 `FormScrollView`），整个调用点没有一行手势仲裁代码。所以这个猜测从未被实测证伪或证实。

市场选择器同时踩两条：页内是 gorhom `useBottomSheetScrollableCreator` 注入的 `SheetList`（虚拟化 + 参与 sheet 手势），宿主是 `snapPoints: ["100%"]` 的满屏 sheet。

## 决策

### 1. 两种版式，共用一套接线

pager 的双向切换接线（点击 → `setPage`、横滑 → `onPageSelected` 回写、`onPageScroll` 每帧喂分数 tab 位）与布局无关，提成 `src/ui/useSwipeTabsPager.ts`。两种版式只差布局：

| | `SwipeTabs` | `SwipePager` |
|---|---|---|
| 页高来源 | 页内容实测，外层跟着长高变矮 | 父容器给死，pager `flex:1` 撑满 |
| 高度插值 | 有（裁剪窗 + 恒高盒两层，ADR 外记于 AGENTS.md / SIGLA-686） | **无** ⇒ pager frame 全程不动，SIGLA-686 那个坑不存在 |
| 页内能否放虚拟化列表 | 否 | 是 |
| tab 头 | 自带（`LineTabs`） | **不画**，调用方自备 |
| 调用点 | Chart 底栏 ×2、Trade 持仓面板、Trade 余额面板 | 市场选择器 sheet |

`SwipePager` 不画 tab 头，是因为消费点的头部未必只有一行 tab——市场选择器在 tab 行和列表之间还夹着子类 chips 与排序表头，塞不进一个壳。调用方自己调 `useSwipeTabsPager` 拿 `position` 喂自己的指示条；`useLineTabsIndicator` 收这个值，**皮肤自备时复用 hook 即可，不必迁 `LineTabs` 组件**（市场选择器的 tab 皮肤与 `LineTabs` 在字号 / 字重 / 下划线颜色与厚度 / 内容缩进五个轴上不同，迁过去要给一个干净原语加五个旋钮）。

🔴 `initialPage` 归各 pager 组件自己 `useState`，**不准提进 hook**：hook 的生命周期可以比 pager 长（市场选择器进搜索态时整只 pager 卸载、hook 仍活着），冻在 hook 里会让重挂后的 pager 回到当年那一页。

### 2. sheet 里放 pager ⇒ 宿主的 content pan **按方向让位**，不是整条关掉

`SheetOptions` 新增 per-sheet 的 `contentPanThresholds`，原样透传给 gorhom 的 `activeOffsetY` / `failOffsetX`（`BottomSheetProps extends Partial<BottomSheetGestureProps>`，`BottomSheetDraggableView` 直接把它们喂给 RNGH 的 `Gesture.Pan()`）。市场选择器传 `{ activeOffsetY: [-12, 12], failOffsetX: [-8, 8] }`。

问题：gorhom 的 content pan 走 RNGH，`react-native-pager-view` 是原生 `UIScrollView` / `ViewPager2`，两者**不在同一棵手势树里**，`simultaneousHandlers` 接不上。不做任何处置的话，斜向滑动会在「翻页」与「关 sheet」之间随机落子。

解法是给 gorhom 那条 pan 加方向门限：**横向先到 8 就认输**（交给 pager），**纵向要到 12 才接管**（交给 sheet 与列表）。分界角 `atan(8/12) ≈ 34°`——偏离垂直 34° 以内的下拉关 sheet，更横的归 pager。

🔒 **`failOffsetX` 必须小于 `activeOffsetY`**，否则 45° 斜滑仍会被判给 sheet：两者同速增长，先到的那个阈值决定归属。

实测角度扫描（θ=0 为垂直向下，固定位移 300~400px / 350ms）：

| θ | 归属 |
|---|---|
| 5° / 20° / 30° | 关 sheet |
| **34° / 40° / 45°** | **死区：两边都不接，无响应** |
| 50° / 60° / 80° | 翻页 |

34° 与理论分界 `atan(8/12)=33.7°` 吻合，模型成立。

🔴 **34°~50° 那段死区是几何上消不掉的**：sheet 在 `dx` 到 8 时认输，而 `PagerView` 是原生识别器、**自己另有一道更高的激活阈值**（实测约 50°），中间这段「sheet 放弃 + pager 没接住」。调 `failOffsetX` 只能让死区搬家，不能让它消失——除非能调低 pager 的激活阈值，而那是原生侧、RN 这边没有开关。

本票**选择把死区留在 34°~50°**，不为填平它而把分界推到 ~49°（`failOffsetX: 14`）：那样 45° 斜滑会关掉 sheet，正是本方案要消灭的「斜着滑随机关掉」。取舍是**「按了没反应」vs「意外关掉」**——前者用户划得更陡或更平就过去了，后者会不声不响毁掉列表位置且不可预测。要推翻这个取舍，先把这段和上面那张表读完。

⚠️ 另一条**非本决策引入**的既有行为：gorhom 的关闭判据是 **velocity 或 distance 二选一**，慢速长拖关不掉（实测 `dy=300/500ms` 不关、`dy=300/350ms` 关）。把手拖拽同样受此约束。

🔴 **不要改用 `enableContentPanningGesture: false` 一关了之。** 那是本票最初的做法，实测发现它把「列表滚到顶后继续下拉 → 关 sheet」（SIGLA-664 定的那条 scrollable 手势接力）**一并干掉**了——两者共用同一条 content pan。满屏 sheet（`100%` + `topInset`）的背板又只露状态栏那条缝、点不到，于是关闭入口会只剩顶部把手一条：

| 关闭路径 | 原状 | `enableContentPanningGesture: false` | 方向门限（本决策） |
|---|---|---|---|
| 顶部把手拖拽 | ✅ | ✅ | ✅ |
| 选中市场即关（业务侧） | ✅ | ✅ | ✅ |
| 拖 body 关闭 | ✅ | ❌ | ✅（够垂直时） |
| **列表到顶继续下拉关闭** | ✅（SIGLA-664） | ❌ **连带失效** | ✅（够垂直时） |
| 点背景关闭 | ❌ | ❌ | ❌ |

最后一行三档都是 ❌：满屏 sheet 的背板点不到，与本决策无关。

整条关掉那一档的实测口径（iPhone 17 simulator，`agent-device@0.21.0`）：列表在顶时于列表区下拉，多组位移 / 时长（`dy` 250~400、400~700ms）**均不关闭，且列表连超出边界的回弹反馈都没有**——手势完全被列表吃掉、没触达 sheet 层。对照组同轮：把手下拖正常关闭，列表不在顶时下拉正常回滚。

考虑过但否决的替代：

- **把列表挪出 pager**（只让 tab 行与某个轻量层横滑）。那样切页就不再保留各页滚动位置，也回不到「tab = 独立页」的心智。
- **自己在 body 上套一层 RNGH 手势做仲裁**（仿 `useChartScrubGesture`）。没必要——gorhom 已经把门限开成第一方 prop，自己套一层还要处理与它内部 pan 的优先级。

⚠️ 给别的 sheet 开这个档位前，先把上面那张表对着那个 sheet 重画一遍：门限只是**按方向**分流，它保不住「body 里有横向手势」之外的任何东西。

### 3. 「一页」的边界按归属划，不按版面划

属于某个一级 tab 的东西全部进页内、随横滑位移；只有真正的公共头留在 pager 外。

| 进页内 | 留在 pager 外 |
|---|---|
| 子类 chips（`deriveSubTabs` 本就是从该页成员派生的） | 搜索框 |
| Pre-IPO 说明条（是子类的函数） | 一级 tab 行（位移的只有它的指示条） |
| 排序表头 | 长按 dex 徽章弹的说明条（点击触发的临时浮层，不属于任何一页） |

排序表头各页内容相同（只吃全局的 `sortPreset`），进页纯粹是为了不与 chips 串位——版面顺序是 chips → 表头 → 列表，拆开就错位。

**已接受的视觉代价**：无 chips 的页（Favorites / All）与有 chips 的页之间横滑，两页排序表头相差 16pt（实测），滑动过程中可见一次上下错位。替代方案只有给无 chips 的页强行留一行空高，那是白占一行。

### 4. 每页各算一次 selection；`packages/market-selector` 零改动

`selectMarkets` 本就是纯函数，行数据是所有页共享的同一份 memo（`useMarketListRows`，perps + spot + outcome 只适配一次）。按页重跑的只有过滤与排序，做法是就地覆写 `mainTab`——与两壳既有的 Outcome / OI 回落同形（只影响当轮、不回写 store）。

chrome 由**激活页**的 selection 驱动。滑动中途它显示旧页的值，落定（`onPageSelected`）才切；chips 是离散字符串列表，无法插值，强行跟手只能做交叉淡入，成本高收益低。

搜索是正交模式、不是 pager 的第七页（`selectMarkets` 在搜索态强制 `view="search"`、整个忽略当前 tab）：整只 pager 让位给一条搜索结果列表，清空后回到原页。

### 5. 非激活页整棵退出 a11y 树

pager 保留选中页 ±1 的挂载窗口（`isPageMounted`），否则滑到一半邻页是空的。代价是同一刻树里有三页且内容重叠——同一个市场在 All 与 Crypto 两页都有，`market-picker-row-BTC` 出现三次。

故 `SwipePager` 给非选中页挂 `accessibilityElementsHidden` + `importantForAccessibility="no-hide-descendants"`。不隐藏则读屏把同一行念三遍，`agent-device` / Maestro 也会因同名 testID 撞见多个命中而选不准。**断言同样按可见页过滤**。

渲染与订阅成本也一并记下：三页在场 = **三条 FlashList 实例 + 三页各自可见行的实时行情订阅**。行数据本身是共享的（`useMarketListRows` 的单份 memo，全 multiverse 只适配一次），`selectMarkets` 的过滤排序每页各跑一次。窗口收窄到 ±0 会让滑到一半的邻页是空的，那是这个交互的全部价值所在，故不收。本票未做设备档的 render-block 量测。

### 6. 切一级 tab 不再回顶

SIGLA-853 修的是「同一条列表换数据源时 FlashList v2 的 `maintainVisibleContentPosition` 把上一视图首个可见行钉在原位」，修法是把 view 拼进列表 `key` 强制重挂。

横滑版式下每页一条列表、view 定死，**换数据源这个前提消失**，故 `marketListViewKey` 去掉 view 这一维，各页滚动位置各自保留（pager 天然如此）。子类 / 排序预设 / Strict 仍会换表，照旧回顶。整屏容器（Markets 屏）仍是单列表换数据源，那边自己在前面补回 view 这一维——两个容器的列表形态**刻意不同**，不是漏改。

## Consequences

- market picker 的下拉关闭现在**带方向条件**：偏离垂直 34° 以内才关，更横的归 pager 翻页（原先任意方向都关）；34°~50° 是一段无响应的死区，理由见决策 2。
- **一级 tab 指示条改为跟手插值 + 自动滚选，两个容器都受影响**——Markets 整屏没有 pager，但同样换成了 `useLineTabsIndicator`（原先是选中项内部的静态 `View`）。这是用户没要求的顺带改动，收益是两处行为一致、指示条不再瞬跳。
- 随之引入一个**自动滚选 16px 偏差**（两个容器都有）：`useLineTabsIndicator` 把 trigger 的 x 当成「滚动内容左缘为原点」，而 tab 行的 16px 左右缩进挂在 `contentContainerStyle` 上、不计入 x，故滚到端点时会差 16px 停住。指示条本身不受影响（它与 trigger 同一参照系）。消除它要给这个共享 hook 加一个 content-inset 旋钮，为一个消费点不值，故接受。
- `react-native-pager-view` 新增第二个消费面，ADR-0126 判据不重开（同一依赖、同一版本）。
- [SIGLA-696](https://linear.app/forsigner/issue/SIGLA-696)（pager 原生翻页不随系统「减弱动效」）的影响面随之扩大到市场选择器。该缺口无第一方开关，本 ADR 不裁定修法。
- Maestro 存量 flow 的 testID 前缀未变（`market-picker-tab-*` / `market-picker-row-*` / `market-picker-subtab-*`）。Maestro 已冻结不新增 flow，重复执行走 `.ad`。
- ~~已知未闭合：点 Strict 走 `replaceSheet` 会整只重建 picker，全部页的滚动位置与搜索词一并丢失~~ **已闭合（[SIGLA-866](https://linear.app/forsigner/issue/SIGLA-866)）**：picker 里的 Token List 改为 sheet body 内的浮层（`ui/SheetOverlayFrame`，在 pager 外、盖住整个 body），不再 `replaceSheet`，picker 本体保持挂载，各页滚动位置不丢。ADR-0063 单槽不叠层不动；Markets 屏不在 sheet 里，仍 `openSheet` 叠一只 Token List sheet。「搜索词丢失」原本就不可达（搜索态下 Strict 入口让位给清除 ×）。注意 Strict **值变了**时 All / Spot 页按决策 6 照旧换表回顶，不受此影响的是其余各页与「只开菜单不改值」。
- 未取到设备证据的一条：指示条跟手的中途帧——`agent-device` 同 session 内命令串行，screenshot 只能拿到手势落定后的帧。单测覆盖了插值数学（分数位 0.5 时指示条宽 62→75、`translateX` 0→41），端到端待人工确认。

## 补记（SIGLA-869）：Markets 整屏并入横滑版式

决策 6 末句「两个容器的列表形态**刻意不同**，不是漏改」**作废**。那句话记的是 SIGLA-865 的范围边界（该票只做 picker），不是一次权衡结论——当时没有任何理由说整屏不能横滑：整屏父容器给死高度（`flex-1`），满足 `SwipePager` 的前提；它不在 bottom sheet 里，决策 2 的方向门限与死区都不适用；Markets 是 tab 根屏，没有 iOS 边缘返回手势与横滑抢。

现状：两个容器同一套版式（一级 tab 横滑 pager、页内 chips + 表头 + 列表、搜索态整只 pager 让位），差异只收在页内列表原语一处（`MarketListRows`：sheet = `SheetList`；整屏 = `FlashList` + 底部垫 tab bar + 二次点 tab 回顶）。整屏的单列表路径与它补的 view 那一维一并删除。

- **二次点 Markets tab 回顶（SIGLA-605）只作用选中页**：三页同时在场，只有选中页（或搜索结果列表）认领 `tabScrollToTop` 的 markets 槽；`useRegisterTabScrollToTop` 的 `tab` 收 `null` 表示「在场但不认领」。切页时新旧页的注册 / 清理发生在同一次 commit，槽按身份清理，留下的恒是新选中页。
- **决策 5 的邻页成本随之扩到整屏**：屏常驻（ADR-0130），聚焦时邻页可见行的 perp mid 订阅也在场——例如停在 Spot 页时 TradFi 邻页的 perp 行会挂 `allMids`。失焦照旧整体断数据。
- 决策 3 的表头 16pt 错位、决策 6 的「切一级 tab 不回顶」同样适用于整屏。
