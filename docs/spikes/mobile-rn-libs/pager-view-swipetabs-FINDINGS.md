# `SwipeTabs` / `react-native-pager-view@8.0.2` 实测记录

承 ADR-0121「第三方行为原语」条目下的 `react-native-pager-view`（`SwipeTabs` 的横滑身，SIGLA-604）。本文件汇总后续几张实现票在设备上做的控制变量实测，供 `apps/mobile/AGENTS.md` 的规则条目引用——正文只留结论，证据在此。

## SIGLA-686：pager 盒跟手变高会掐断横滑手势——六组控制变量实测

**背景**：`SwipeTabs` 横滑切页失效——pager 收得到手势但 `contentOffset` 不动，点 tab 切页正常。票面原猜测「外层 `ScrollView` 赢下了两个轴」，经下述控制变量实测**证伪**。

（iPhone 17 simulator，Chart perps 底栏，逐条只改一处，2026-09-15 前后）：

1. 外层 `ScrollView` 加 `scrollEnabled={false}` ⇒ 竖向确实不滚了、横滑**照样不切页**（排除「外层 ScrollView 赢下横轴」）。
2. 一只裸 `PagerView`（三个纯色页 + 固定 90pt 高）塞进**同一只** `ScrollView` 里 ⇒ 横滑**正常翻页并吐 `onPageSelected`**（排除「嵌套在 ScrollView 里天然不能横滑」）。
3. 把 `AnimatedPagerView` 换回裸 `PagerView` ⇒ 仍不切页（排除 reanimated 的 animated component 包装本身）。
4. 把包着 pager 的 `Animated.View` 换成写死 `height: 300` 的普通 `View` ⇒ **切页恢复**（首次锁定嫌疑到「pager 盒高度」）。
5. 换回 `Animated.View` 但 `useAnimatedStyle` 返回常量 `300` ⇒ 切页仍正常（排除 `Animated.View` 本身，锁定嫌疑到「高度值是否变化」）。
6. 恢复真实的跟手插值公式、只把入参改成 `Math.round(position)`（降低每帧变化的抖动频率但仍会变）⇒ 切页正常。

⇒ **唯一的因是「pager 盒高度每帧在变」**：iOS 侧 SwiftUI `TabView` 托的 `UICollectionView` 每次 frame 变化就被重新布局一次，正在进行的拖拽当场被掐掉。不是嵌套结构、不是 reanimated 本身。

修法：高度拆两层——外层裁剪窗跟手插值变高，里层 pager 盒在横滑期间恒高（= 所有量到的页里最高的那个，`tabPagerMath.ts` 的 `pagerBoxHeight`，只在最高页实测高变化时改一次）。详见 [SIGLA-686](https://linear.app/forsigner/issue/SIGLA-686)。

**交叉验证**：SIGLA-635 的 crosshair 横向拖读数全程不受影响——它走 RNGH 自己的 `Gesture.Pan()` 识别器，不改变任何 frame，与 pager 那只 collection view 的 `panGestureRecognizer` 无关。这条与上面六组控制变量互相印证同一个根因。

## 已知残余（未消灭，非缺陷回归）

盒高变化本身仍是一次 pager frame 变化，只是把频率从「每帧」降到「最高那页实测高变了」。页内容在拖拽中途长高/变矮（挂单成交改行数、持仓被平）理论上仍会掐断那一次拖拽——四个调用点（Chart perps 三 tab / Chart spot 两 tab / Trade perps 持仓面板 / Trade spot 余额面板）当前形态下未观测到，因为价格刷新不改行高、行数变化都发生在拖拽之外。另有一个单帧瑕疵：`heights` 走 shared value 立刻生效，`setBoxHeight` 要等下一次 commit，两者之间有一帧裁剪窗可能比盒高，表现为高页底部被切掉一帧。

**口径限制**：iPhone 17 simulator + `agent-device@0.21.0`；Android 未测。
