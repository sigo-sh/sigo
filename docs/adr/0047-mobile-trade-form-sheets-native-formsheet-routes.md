---
status: superseded
date: 2026-06-28
supersedes: []
amends:
  - 0035-mobile-ui-bespoke-primitives-on-nativewind-no-component-kit
superseded_by:
  - 0060-mobile-sheets-route-based-declarative-gorhom
amended_by: []
codified_in: []
---

# mobile 交易表单 bottom sheet = 原生 Expo Router formSheet route（退役 gorhom Sheet）+ 写反馈 toast 上提 root

## Status

⚠️ **superseded by [ADR-0060](./0060-mobile-sheets-route-based-declarative-gorhom.md)（2026-07-07）**——真机复现证伪本 ADR 的失效根因：reanimated worklet 实测活着（PercentSlider 拖拽为证），gorhom 失效真凶是命令式 `BottomSheetModal` 的 `@gorhom/portal` teleport（非 worklet 死/非二进制陈旧）。修法改为路由式声明式 gorhom（`transparentModal` 路由 + `<BottomSheet>` + `SheetScreen`），取回设计保真。本 ADR 的原生 formSheet 是能用的 workaround 但归因错，不再是终态。

accepted（2026-06-28，mobile 订单类型选择 grilling 产出）。**supersede [ADR-0035](./0035-mobile-ui-bespoke-primitives-on-nativewind-no-component-kit.md) §决策3 的 sheet 底座选型**（gorhom over native-sheet）于 trade 表单域。承接 [ADR-0036](./0036-mobile-routing-expo-router-tabs-and-store-driven-active-market.md)（Expo Router + overlay 挂 root Stack）、[ADR-0046](./0046-mobile-order-signer-embedded-master-direct-sign-by-custody.md)（市价单写路径 / `useMobileOrderSubmit`）。落地分支 `feat/mobile-order-type`。

## 背景

[ADR-0035](./0035-mobile-ui-bespoke-primitives-on-nativewind-no-component-kit.md) §决策3 当初**选 `@gorhom/bottom-sheet` 作 mobile 主交互容器**（下单/转账/picker 的 `Sheet`），并**显式否决** `@lodev09/react-native-true-sheet`（原生 `UISheetPresentationController`），理由 =「设计保真 > 原生手感」（嫌原生 sheet 长相受系统约束）。

**实测推翻了这个前提**：gorhom `BottomSheetModal` 在本 build **全局静默失效**——`present()` 调了但 reanimated worklet 动画不跑 → 零渲染、无报错。trade 区所有挂 `src/ui/Sheet`（gorhom）的 sheet 点了**纹丝不动**。本次 grilling 在 iOS simulator 实证对照坐实：

| 点击对象 | 底座 | 结果 |
|---|---|---|
| 订单类型下拉「限价」 | `src/ui` gorhom Sheet | 🔴 点了零弹出，屏幕无变化 |
| 「逐仓」保证金 pill | `app/margin-mode.tsx` 原生 formSheet | 🟢 底部抽屉完美弹出（抓手 + 卡 + 确认） |

也就是说：gorhom 当初的「保真」承诺在本设备上是**负无穷保真**（根本不渲染），而被否决的「原生 sheet」反而是唯一活着的方案。`feat/mobile-margin-mode`（commit `2c6291ad`）已经在没有 ADR 的情况下把 margin-mode / leverage 从 gorhom 迁到**原生 formSheet route**（`presentation:"formSheet"`，由 `react-native-screens` 的 `UISheetPresentationController` 原生呈现，不碰 reanimated），login / logout 亦然。本 ADR = 把这个既成事实**收编成可引证的决策**，并补完 trade 表单**剩下的三个**仍挂死 gorhom 的 sheet（OrderType / Unit / Confirm）。

> 根因（gorhom 为何死）未最终定位（疑似原生二进制陈旧 / reanimated worklet 注册问题，见诊断记录）。但**修复策略不依赖根因**：原生 formSheet 是构造上更稳的方案（不依赖 JS 动画线程），即便 gorhom 某天修好也不回头。

## 决策

### 1. trade 表单 bottom sheet = 原生 Expo Router formSheet route，不用 gorhom

凡 trade 表单内的「弹个抽屉选一项 / 确认一步」交互，一律建成 `app/<name>.tsx` 的 **`(tabs)` 同级 route**，`Stack.Screen options={{ presentation:"formSheet", sheetGrabberVisible:true, sheetAllowedDetents:[...], sheetCornerRadius:24 }}`。打开 = `router.push("/<name>")`，关闭 = `router.back()`。镜像既有 `app/margin-mode.tsx` / `app/leverage.tsx` 样板。

本次落地三个：

| route | 性质 | 读 | 写 |
|---|---|---|---|
| `app/order-type.tsx` | **纯本地态**（零签名） | `useOrderDraft().tab` | 选完 `setDraft({tab})` + `router.back()` |
| `app/order-unit.tsx` | **纯本地态**（零签名） | `orderBasis` + `useActiveMarket` + `useResolvedTradingMode` | 选完 `setDraft({orderBasis})` + back |
| `app/order-confirm.tsx` | **自包含写**（真提交） | store 重算 `useOrderEstimate` | 内部调 `useMobileOrderSubmit`（[ADR-0046](./0046-mobile-order-signer-embedded-master-direct-sign-by-custody.md)）|

### 2. sheet body = 纯 presentational，route 提供 formSheet 容器

`OrderTypeSheet` / `UnitSheet` / `ConfirmSheet` 从「自裹 gorhom `<Sheet open onClose>`」改造成**纯 body**（无 `open`/`onClose`、不裹任何 sheet 容器），route 负责 formSheet 呈现 + 注入数据/回调。镜像 `MarginModeSheet` / `LeverageSheet`（已是纯 body）。命名沿用 `*Sheet`（与既有纯 body 一致，「Sheet」指其语义角色而非自带容器）。

### 3. 写反馈 toast（`TradeToastProvider`）从 TradeScreen 上提到 root `_layout`

`TradeToastProvider` 原本只包 `TradeScreen` 子树 → `(tabs)` 同级的 route **在 provider 外、`useTradeToast` 退化为 no-op**。这正是 margin-mode/leverage 被迫改用内联红字的原因（workaround，非本意）。

写反馈本就是 **app 级横切关切**（下单 / margin / 杠杆 / 充值都要），故 `TradeToastProvider` 提到 root `_layout` 包住 `<Stack>`：所有 route + 屏共享同一 toast 通道，`useMobileOrderSubmit` **零改复用**（它本就用 `useTradeToast`）。

- **perf**：`TradeToastProvider` 以 `children` prop 接树；notify 触发 setMessage 只重渲 provider 自身 + overlay，`children`（`<Stack>` 元素引用不变）被 React bail-out 不重渲。安全。
- **native sheet 遮挡（已消化进 Confirm 设计）**：原生 formSheet 由独立 native VC 呈现在 RN 根视图**之上**，故 sheet 还开着时 root 的 toast 浮层被它**挡住**。因此 Confirm route 的反馈分两段：**pending 期走 sheet 内联 spinner**（可见），**最终结果 toast 在 `router.back()` 关 sheet 后**才在交易屏可见。中间步骤（首次下单的 builder-fee 多步 toast）被挡但无害（spinner 已表「进行中」）。提交完成（成功/失败都）`router.back()`，让结果 toast 落到交易屏。

### 4. 范围收敛

- **限价提交不接**：维持 [ADR-0046](./0046-mobile-order-signer-embedded-master-direct-sign-by-custody.md) §D7「本期仅 Market」。选「限价」可弹 sheet、可填价，但 Confirm 仍 `if(isLimit) notify("限价即将接入")` + back。限价写路径（`usePlaceOrder kind:"limit"` + tif/postOnly）是独立 feature，需额外 testnet QA，另开。
- **Pro 组（Scale/Stop/Take/TWAP）维持置灰占位**：mobile 这几套下单表单根本没建（web 各自独立 feature），强行开 = 重写四套表单 + 提交，远超本任务。
- **MarketPicker / WalletSwitch 等其余 gorhom sheet 不在本次**：同病（gorhom 死）但另开 track。本 ADR 的决策对它们同样适用，迁移是机械套用本样板。

## 考虑过的方案

- **修 gorhom（定位根因让 `Sheet` 复活）**：拒绝——根因疑似原生二进制 / worklet 注册，定位成本高且不确定；原生 formSheet 不依赖 JS 动画线程，构造上更稳，是更优终态而非临时绕行。即便 gorhom 修好也不回头。
- **保留 gorhom Sheet、只在 OrderForm 内不用 route**：拒绝——sheet 死了选不了类型、按不出确认框，市价单整条链断在 UI（实测点「买入」弹不出 ConfirmSheet）。
- **order-confirm 把 submit 留在 OrderForm、route 只做确认 UI 信号回传**：拒绝——跨 route 经 store flag 信号回传会引入 effect-触发提交反模式（react-doctor 拦），且 OrderForm 屏在 route 呈现时仍挂载但被遮，编排绕。route 自包含（读 store + 重算 est + 内部提交）更直、镜像 margin-mode。
- **toast 不上提、Confirm route 纯内联反馈**：拒绝——丢掉 builder-fee 多步提示与「下单成功」文案，且要把 `useMobileOrderSubmit` 的 toast 拆成返回值给 route 内联，反而改动更大。toast 本就该 app 级。
- **引 `react-native-true-sheet`（[ADR-0035](./0035-mobile-ui-bespoke-primitives-on-nativewind-no-component-kit.md) 当初否的那个）**：不必——Expo Router 内置 `presentation:"formSheet"` 已用 `react-native-screens` 的 `UISheetPresentationController` 给出同等原生 sheet，零新依赖。

## 后果

- mobile trade 表单的全部 bottom sheet 迁到原生 formSheet route；`src/ui/Sheet`（gorhom）在 trade 域不再使用（其余域待迁，[ADR-0035](./0035-mobile-ui-bespoke-primitives-on-nativewind-no-component-kit.md) 列它为「唯一第三方」的前提随之松动，留待后续 ADR 收尾全域退役）。
- `TradeToastProvider` 成为 app 级写反馈通道（root `_layout`）；margin-mode/leverage 的内联红字可在后续顺势改回 toast（**本任务不动**，最小变更）。
- 市价单提交链路（`useMobileOrderSubmit`）零改，仅调用点从 OrderForm 搬进 order-confirm route。
- 选择器交互（选类型/选单位/确认）从「点了没反应」变为可用；本次 UI 改动经 `verify-mobile`（iOS simulator + Maestro）实测三 sheet 弹出 + 截图取证。签名活路径仍依赖 [ADR-0046](./0046-mobile-order-signer-embedded-master-direct-sign-by-custody.md) 的 testnet QA 闭环。

---

## Addendum（2026-07-05）：formSheet body = `surface`（抬升面），非 `bg`；全平列表 `fitToContents`

修「全部平仓」sheet 视觉不符设计稿时暴露的两条跨 sheet 约定，一并收敛。

### 1. 所有 formSheet body 底色 = `surface`（#141414），非 `bg`（#030303）

**问题**：12 个 formSheet（`login`/`margin-mode`/`leverage`/`order-type`/`order-unit`/`order-confirm`/`enable-trading`/`position-close`/`position-limit-close`/`position-margin-adjust`/`position-reverse`/`position-close-all`）此前 body 一律用 `bg`（页面最暗档），内容卡/控件 `surface-2` 直接浮在纯黑上，**无「浮层」感**。设计稿的通用 `Sheet` 组件 body = `T.surface`（抬升面），卡片 = `T.surface2` —— **两级 elevation** 才是意图。呼应 web 侧 [ADR-0056 Addendum]（`uikit` 浮层 `popover` 独立抬升，浮层不能与页面同底）。

**决策**：`_layout.tsx` 12 个 formSheet 的 `contentStyle.backgroundColor` + 各 `*Route.tsx` 容器根 `bg-bg` → `surface`。根 `<Stack screenOptions>` 默认底 + 各 pushOverlay / tab 屏**维持 `bg`**（它们是常驻页面不是浮层）；`transparentModal`（登出确认）维持透明。

**内层撞色随之上抬一档**（body 变 surface 后，直接贴 body 的 `surface` 元素会隐形）：`EnableTradingRoute` 步骤卡 + `LoginPanel` 禁用态按钮 `surface` → `surface-2`。嵌在 `surface-2` 输入框内部的 `surface` chip（Market/Limit Close 的币种/单位 chip）**不动**——它们是 field 内的「凹陷 chip」局部对比，不贴 body。

**取舍**：只改全平会让它成 12 sheet 里唯一异类，故按大佬拍板**一次性全量对齐**（blast radius = 12 route + 24 处，作为独立「sheet elevation 对齐」改动做干净），而非逐 sheet 漂移。

### 2. `position-close-all` 高度 = `sheetAllowedDetents: "fitToContents"`

**问题**：全平 sheet 用固定 `[0.6, 0.9]` detent → 至少撑 60% 屏高，持仓少（1~2 个）时底部一大片空白，不符设计稿 Sheet「贴底 + 按内容高度收放（`maxHeight:88%`）」。

**决策**：改 `"fitToContents"`（`react-native-screens` 4.16 支持，iOS 另带底 inset padding）。配套结构：容器**去 `flex-1`**（否则与自动高度互斥）；持仓列表 `ScrollView` 按窗口高 `maxHeight ≈ 50%` 封顶内滚，标题/警示/按钮钉住不滚；loading 态给 `minHeight` 防塌成一条缝。

**范围**：仅全平（其内容随持仓数变长变短，唯一需要内容自适应的 sheet）；其余 sheet 内容基本定长，维持各自 detent，不动。
