---
status: accepted
date: 2026-09-27
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# ADR-0148: mobile 的 sheet 遮挡按实际覆盖判定，不按「开着」

## 状态

Accepted（2026-09-27，实现票 [SIGLA-889](https://linear.app/forsigner/issue/SIGLA-889)）。

**部分 supersede**：

- [ADR-0115](./0115-trading-runtime-independent-of-display-scheduling.md)「展示发布与业务需求」节中「sheet 遮挡」一词的判据，以及该节末段「主动草稿命令同步发布确认帧」一条（整条撤销）。
- [ADR-0130](./0130-shell-wide-screen-demand-boundary-screens-stay-mounted-data-detaches.md) 决策 1 三信号里的 sheet 信号：由「有 sheet 开着」改为「sheet 实际盖满」。

两份 ADR 的其余内容（display / data 两根轴、失焦只断数据、屏常驻不卸载、命令不读展示视图）不变。

## 背景

mobile 的 grouping sheet 里点档位，页面上的值要等 sheet 下滑动画播完（约 700ms）才变。根因不在盘口：`ScreenDemandBoundary` 以 `useIsSheetOpen()`（`content !== null`）判遮挡，sheet 一开页面就进 `display: false`，直到 gorhom `onDismiss` 清内容才恢复。

这条判据的前提是「sheet 开着 = 页面看不见」，而 mobile 的 sheet 几乎全是半高（全仓只有 market picker 是 `snapPoints: ["100%"]`），页面上半截始终露在 scrim 后面：

- 看得见的价格 / 盘口 / 仓位在 sheet 开着期间被冻结，且没有 stale 标记。交易界面上，冻结的看得见的价格比晚一拍更糟。
- 同一错误前提已经打过一轮补丁：ticket runtime「隐藏时强推确认帧」（perps / spot 各一处）与 ADR-0115 为此加的例外条款。盘口 grouping 是漏补的那一处；照这个模式，每个带写口的 store 都要各补一遍，而盘口的展示订阅是逐消费者的（`createDisplaySubscription` 暂停即退订），连补的通道都没有。
- 影响所有包了 boundary 的屏（Trade / Home / Prediction / Earn）。

## 决策

### 1. 遮挡 = 容器给出的实际覆盖

`SheetHost` 把 gorhom 的对外 `animatedPosition`（屏坐标，已含 `topInset`）接进一个 shared value，`useAnimatedReaction` 在 UI 线程逐帧判 `sheetCoversScreen(position, topInset)`（顶边抵到状态栏安全区 ±1pt 即盖满），只在跨界那一帧 `runOnJS` 写 `sheetStore` 的 `occluding`。

- 半高 sheet：从不遮挡，背后页面全程实时。
- 全屏 sheet（market picker、被内容撑满的动态高 sheet）：盖满才遮挡；关闭动画或手势下拉一离开顶边就解除——页面在下滑第一帧恢复，不等 `onDismiss`。
- 零 per-sheet 配置：以后新增的 sheet 自动按实际覆盖判。

这与 ADR-0130 决策 4「不造第二份可见性真相源」一致：位置是容器给的，壳只翻译成需求。

`useIsSheetOpen` / `isSheetOpen` / `subscribeSheetIdle`（「开着」）语义不变，继续服务 toast / 触觉的 defer-until-idle——「开着」与「盖满」是两个概念，分开两个出口。

### 2. `ScreenDemandBoundary` 读「盖满」

`!onScreen → IDLE`；`occluding → DATA_ONLY`；否则 `ACTIVE`。三档仍是模块级常量。

### 3. 撤销「主动命令确认帧」

ticket runtime 隐藏时不再强推 snapshot。隐藏现在只剩「真看不见」（失焦 / 后台 / 被全屏盖满），没有消费者需要确认帧；恢复时 `setDisplayActive(true)` 的 publish 读出最新草稿。spot runtime 的 `transition(intent, publishCommandEdit)` 随之收成单参。

保留 `useDismissSheetAfterSelectionCommit`：它保证的是「sheet 自己的新勾选先 commit，再起退场动画」，与背后页面是否冻结无关；grouping sheet 也接入它，与票据的 6 个选择型 sheet 同一套。grouping sheet 的行改走 `ChoiceSheet` 单门，切档在途（`pendingOptionId`）仍画列表，勾选当场落到新行。

## 取舍

- 半高 sheet 开着时页面与 sheet 同时渲染。gorhom 动画跑在 UI 线程，JS 忙不掉帧；页面侧仍受 ADR-0115 的展示合并预算约束。真机上 grouping sheet 开着 + 盘口高频时的拖拽跟手与 JS long task 按 ADR-0115 口径复测，结论记在 SIGLA-889。
- ticket runtime 的展示门控仍是 runtime 级（page 与 sheet 共用一份 `displayActive`），不是像盘口那样逐消费者。今天消费 ticket 展示的 sheet 只有 6 个短选择 sheet（无输入框，不会被键盘顶满），不会被自己盖满。**复核触发条件**：出现会盖满屏幕、且消费 ticket 展示的 sheet（例如带输入框、键盘顶起后撑满的 ticket 面），届时把 ticket 展示改为逐消费者订阅（`createDisplaySubscription`），不得回头恢复确认帧。
- 不做：客户端用旧快照先聚合新档位。那是造金融展示数据；新档位等 `l2Book` 首帧（[HL 订阅文档](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions)）。

## 后果

- grouping 选档：标签、勾选、档位骨架同帧变，新快照一到就画，不等 sheet 关。
- 所有半高 sheet 背后的行情与账户数据保持实时。
- 删掉两处 runtime 特例和一条 ADR 例外，今后新增带写口的 store 不必再为 sheet 补发帧。
