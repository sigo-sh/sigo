---
status: superseded
date: 2026-07-07
supersedes:
  - 0047-mobile-trade-form-sheets-native-formsheet-routes
amends: []
superseded_by:
  - 0063-mobile-sheets-imperative-bottomsheetmodal-single-host
amended_by: []
codified_in: []
---

# mobile 全部 bottom sheet = 路由式声明式 gorhom（transparentModal 路由 + 声明式 `<BottomSheet>` + SheetScreen 深模块）

## Status

⚠️ **superseded by [ADR-0063](./0063-mobile-sheets-imperative-bottomsheetmodal-single-host.md)（2026-07-11）**——本 ADR 的路由式声明式底座留下「bottom sheet 关闭后重开要点两次」缺陷（`transparentModal` 路由充当浮层、dismiss 转场帧遮挡触发按钮），且本 ADR「命令式 `BottomSheetModal` 不可救」的前提被证伪：去掉 `FullWindowOverlay` + `BottomSheetModalProvider` 挂对位置后，命令式 modal 完美渲染。修法改回**单一常驻命令式 `BottomSheetModal`**（SheetHost + `openSheet`/`dismissSheet`），退役本 ADR 的 sheetRoute 群 + `SheetScreen`。下方原文保留作历史。

accepted（2026-07-07，mobile sheet 统一 grilling + 真机复现产出）。**supersede [ADR-0047](./0047-mobile-trade-form-sheets-native-formsheet-routes.md)** 于 mobile sheet 底座选型，并**订正 ADR-0047 的失效根因判断**。承接 [ADR-0035](./0035-mobile-ui-bespoke-primitives-on-nativewind-no-component-kit.md) §决策3（sheet 底座选 gorhom）、[ADR-0036](./0036-mobile-routing-expo-router-tabs-and-store-driven-active-market.md)（Expo Router + overlay 挂 root Stack）。落地分支 `feat/mobile-gorhom-route-sheets`（PRD/issues 见 `.scratch/mobile-gorhom-route-sheets/`）。

## 背景

[ADR-0047](./0047-mobile-trade-form-sheets-native-formsheet-routes.md) 观察到 gorhom sheet「`present()` 调了不弹、无报错」，**归因为「reanimated worklet 动画不跑 / 疑似原生二进制陈旧」**，据此把 trade 域 12 个 sheet 退役成**原生 formSheet 路由**（`react-native-screens` 的 `UISheetPresentationController`）。这留下混合态：trade/account 走原生 formSheet（设计受系统约束）、MarketPicker + `src/ui/Sheet` 仍挂命令式 gorhom `BottomSheetModal`（实际不弹）。

**2026-07-07 真机复现（iOS simulator，gorhom 5.2.14 × reanimated 4.1.7 × RN0.81 × Expo54）证伪了 ADR-0047 的根因**：

| 探针 | 结果 | 结论 |
|---|---|---|
| PercentSlider 拖拽（Pan 手势 worklet + `runOnJS` 提交） | 🟢 滑块动 | **reanimated worklet 活着**（推翻「worklet 不跑」） |
| `BottomSheetModal.present()`（命令式，MarketPicker） | 🔴 零渲染、无 scrim | 命令式 modal 机制坏 |
| 声明式 `<BottomSheet>`（塞进一个路由当内容） | 🟢 完美渲染 + scrim | 路由式声明式方案成立 |

**真根因**：不是 gorhom 本体、不是 reanimated、不是二进制陈旧——是**命令式 `BottomSheetModal` 的 `@gorhom/portal` teleport 机制**在 Expo Router 原生栈 + 本组合下失效（社区 gorhom #2322 renders-under-screen / #2035 / #2020 / #1884 同类）。它对**所有** `BottomSheetModal` 全局生效（与从哪个屏 present 无关），但**只坏这一个组件变体**；声明式 `<BottomSheet>`（原地渲染、不 teleport）不中招。gorhom 5.2.14 依赖仅 `@gorhom/portal`+`invariant`（纯 JS，无原生模块），其 JS 随 metro bundle 走。

ADR-0047 的原生 formSheet 是**能用的 workaround**，但（a）归因错，（b）用原生 sheet 牺牲了 ADR-0035 当初选 gorhom 的设计保真。

## 决策

### 1. 全部 sheet = 路由式声明式 gorhom（单一底座）

每个 bottom sheet = 一个 Expo Router **`transparentModal` 路由**（`animation:"none"`、透明底），路由内容渲染**声明式** `<BottomSheet>`（常开 `index=0`）。**不再用命令式 `BottomSheetModal` + `present()`/`dismiss()`**——那正是坏掉的组件。关闭统一收口 `router.back()`：下拉（`enablePanDownToClose`）、点 backdrop（`pressBehavior:"close"`）、业务主动完成三条路都汇到它。

真机验证（order-type tracer）：抽屉从底部滑上、backdrop scrim 压暗背后 Trade 屏、下拉 `router.back()` 回 Trade——端到端通。

### 2. `SheetScreen` 深模块（单一 seam）+ 容器可换门

由 `src/ui/Sheet`（命令式封装）就地改造为 `src/ui/SheetScreen`：封装全部 sheet chrome（声明式 `<BottomSheet>` + backdrop + handle + `surface` 底 + 圆角 + `keyboardBehavior:"interactive"` + `onClose → router.back()` + `isClosing` 幂等守卫防双 pop）。对外接口 `title?`（由 body 自渲）/ `snapPoints?`（省略=`enableDynamicSizing` 内容自适应）/ `children`。滚动交给 body 自带（`BottomSheetScrollView`/`BottomSheetFlatList`），避免双 scroll。

**gorhom 的 import 只准出现在 `SheetScreen` 一个文件**——容器可换门：`@expo/ui/community/bottom-sheet` 是 gorhom `BottomSheet` API 的 drop-in（底层原生 SwiftUI/Compose/vaul、零 reanimated 依赖），待其出实验期（现 alpha + 本 App 在 SDK 54，本期不上），换这一处 import、各路由/body 零改即可迁到原生底座。

### 3. sheet 路由呈现 = 直接挂根 Stack + 共享 `sheetRoute` options（不走嵌套 `(sheets)` navigator）

sheet 路由作**根 Stack 直接子屏**（同已验证的 `account-logout-confirm` transparentModal），共享一个 `sheetRoute` options 常量（`{ presentation:"transparentModal", animation:"none", contentStyle:{ transparent } }`）DRY。

**放弃**了 grilling 里设想的 `app/(sheets)/` 嵌套路由组：嵌套 navigator + transparentModal 会引入 nested-modal back-stack 复杂度（未在真机验证），而直接挂根是已证正确的呈现路径。DRY 目标由共享常量达成；代价仅「新 sheet 需加一行 `<Stack.Screen options={sheetRoute}>`」（非「零接线」），换来构造正确性——权衡取正确性。

### 4. 迁移范围 + 退役

14 个 sheet 全部收敛到本底座：trade 表单（order-type/unit/confirm、margin-mode、leverage）、仓位操作（close/margin-adjust/reverse/close-all）、account/onboarding（login、enable-trading）、MarketPicker。**退役**：`src/ui/Sheet` 命令式封装（最后消费者 AccountIdentityPanel/WalletSwitch 迁完即删）、MarketPicker 命令式 `BottomSheetModal`、`BottomSheetModalProvider`。**薄路由铁律（ADR-0052）不破**，装配留 `*Route` 容器。

### 5. logout 居中确认框判出局

`account-logout-confirm`（居中 transparentModal dialog）不属 bottom sheet 集合，保留现状——销毁性操作确认用居中 alert 是双平台惯例，与「选一项/填一步」的底部抽屉语义不同。

## 考虑过的方案

- **维持 ADR-0047 原生 formSheet**：拒绝——归因已被证伪；原生 sheet 牺牲设计保真（ADR-0035 选 gorhom 的初衷），且留两套 sheet 系统（原生 + 残留命令式 gorhom）双心智。
- **修命令式 `BottomSheetModal`（定位 portal 根因）**：拒绝——方案已用声明式绕开坏组件，无需深挖 portal 具体失效点；且命令式 present 相比路由式在 Expo Router 下本就是次优（无 deep-link、手动管可见态）。
- **`app/(sheets)/` 嵌套路由组**：拒绝（见决策3）——nested-modal 未验证，直接挂根已证正确。
- **直接上 `@expo/ui` 原生 bottom sheet**：不现在——alpha + SDK54；留容器可换门低成本升级路径（决策2）。

## 后果

- mobile 全部 bottom sheet 迁到路由式声明式 gorhom 单底座，拿回设计保真、消除混合态。命令式 `BottomSheetModal` + `src/ui/Sheet` + `BottomSheetModalProvider` 退役。
- 新增 sheet = 建 `*Route`（`<SheetScreen>` 包纯 body）+ 薄路由 + 一行 `sheetRoute` Screen。
- 各 `*Route` 装配/提交 wiring 零语义改动（换容器层，非重写）。
- 容器锁在 `SheetScreen` 一个文件，`@expo/ui` 升级路径就绪。
- 验证走 `verify-mobile`（Maestro + simulator）；⚠️ Maestro 的 XCUITest 自动化 session 在复杂 RN 屏偶发 `EXC_BAD_ACCESS` 崩 App（仪器噪音非 App bug），故 sheet 验证优先用 **deep-link 直达路由 + `simctl` 截图**，少用 `maestro tapOn`/`hierarchy`。
- 签名活路径仍依赖既有 testnet QA。
