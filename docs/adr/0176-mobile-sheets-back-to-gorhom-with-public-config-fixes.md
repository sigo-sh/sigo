---
status: accepted
date: 2026-10-16
supersedes: []
amends:
  - 0175-mobile-sheets-native-true-sheet-single-host
superseded_by: []
amended_by: []
codified_in: []
---

# mobile bottom sheet 底座回到 gorhom，用三项公开配置修复其缺陷（TrueSheet 退役）

## Status

⚠️ **已被 [ADR-0233](./0233-mobile-native-truesheet-feature-owned-lifecycle.md) 取代（2026-11-03，SIGLA-1918 删除 gorhom 底座）**：底座改回 TrueSheet（带关闭吞点击原生 patch），sheet 生命周期归所属功能，全局单宿主与 `openSheet` 系命令一并退役。下方原文保留作历史。

accepted（2026-10-16，大佬裁定：TrueSheet 关闭期间吞点击「体验太差」，回到 gorhom）。**supersede [ADR-0175](./0175-mobile-sheets-native-true-sheet-single-host.md)** 的底座选型（决策 1、3、5、6、7）；保留 ADR-0175 决策 2 的对外契约（`openSheet` / `dismissSheet` / `dismissSheetAndWait` / `replaceSheet` / `SheetOptions` 签名不变）与 ADR-0063 的单一常驻命令式宿主形态。

落地分三票：[SIGLA-1468](https://linear.app/forsigner/issue/SIGLA-1468)（本 ADR + FINDINGS）→ [SIGLA-1469](https://linear.app/forsigner/issue/SIGLA-1469)（底座回到 gorhom）+ [SIGLA-1470](https://linear.app/forsigner/issue/SIGLA-1470)（输入框按宿主切换）→ [SIGLA-1471](https://linear.app/forsigner/issue/SIGLA-1471)（全量回归）。

证据：[`docs/spikes/mobile-true-sheet/dismiss-swallows-taps-FINDINGS.md`](../spikes/mobile-true-sheet/dismiss-swallows-taps-FINDINGS.md)（原始数据在 `.scratch/mobile-sheet-double-tap/`）。

## 背景

ADR-0175 换上 TrueSheet（iOS `UISheetPresentationController`）当天，大佬手动复现：**点蒙层关闭 sheet 后快速点背后按钮（如杠杆），要点两次才弹出**。

实测（iPhone 17e simulator，CGEvent 亚秒级连点；agent-device 单条命令 ~1s，测不进这个窗口）：

1. **点击在 JS 之前就丢了**：关闭后约 500ms 内的点击，JS 侧连下单面根 View 的 `onTouchStart` 都收不到；`sheetHost` 的排队逻辑与杠杆按钮链路无问题。
2. **原生层改不干净**：给 TrueSheet 打了 5 版原生 patch（自绘滑出、快照 overlay + 无动画 dismiss、自装蒙层识别器、容器退出 hit-test、提前发 willDismiss）。可点边界从 ~550ms 缩到 ~335ms，但 UIKit 仍把「无动画」dismiss 推迟约 240ms 才完成；这段时间里 hit-test 已命中背后的 RN 视图（`isIgnoringInteractionEvents=0`），点击仍到不了 JS。再往下要 patch RN 的 `RCTSurfaceTouchHandler`，不做。
3. **gorhom 也有同样的窗口，但原因在 JS 层**：`BottomSheetBackdrop` 要等 `animatedIndex <= disappearsOnIndex`（关闭动画播完）才把 `pointerEvents` 设成 `none`，关闭期间一直挡着背后。
4. **ADR-0175 记录的 gorhom 两条缺陷可用公开配置消除**（ADR-0175 当时把它们算作「补丁 + 手调参数」否决；本次实测后重新评估）。

## 决策

### 1. 底座 = `@gorhom/bottom-sheet@5.2.14`（命令式 `BottomSheetModal` 单宿主，恢复 ADR-0063 形态）

TrueSheet 依赖、其 sheet 门、ESLint `TRUE_SHEET_SINGLE_DOOR_BAN` 退役；gorhom 的 portal 竞态 pnpm patch（`df884ce7f`）与 `BottomSheetModalProvider` 恢复。

### 2. 三项修复，全部是 gorhom 公开 API，不新增补丁

| 缺陷 | 修法 | spike 实测（2026-10-16） |
| -- | -- | -- |
| 关闭/弹出回调晚：RA4 删了 `restDisplacementThreshold`，spring 收尾 682–698ms | `animationConfigs={useBottomSheetTimingConfigs({ duration: 280, easing })}`：timing 取代 spring，完成时机确定 | close 281–334ms，present 267–310ms |
| 动态高 sheet 弹出尾段爬行：mask `paddingBottom` 随逐帧位置重排 ⇒ detent 抖 ⇒ spring 重启 50+ 次 | `overDragResistanceFactor={0}`：padding 恒 0，不再逐帧重排 | Add wallet：`animate -1->0` 1 次，~0.8s 到位 |
| 关闭期间蒙层吞背后点击 | `onAnimate` 目标 index < 0 时，蒙层外层 View `pointerEvents="none"` | 关闭后 ≥~140ms 点杠杆 8/9 一次弹出（排队到 onDismiss 后）；点 Short 4/4；下滑关闭后 150ms 点杠杆 2/2 |

代价：`overDragResistanceFactor={0}` 去掉了拖过头的阻尼手感；动画曲线从 spring 改为 timing。

**已知残余**：关闭开始后约 70ms 内的点击仍会落在蒙层上（关闭状态要从 UI 线程回 JS 再重渲染）。人手从蒙层移到另一个按钮基本做不到这么快，接受。

### 3. 输入框保留合一后的 API，内部按宿主切换

ADR-0175 决策 5 把 `Sheet*` / `Screen*` 三对合并为 `Input` / `Field` / `SearchField`。**API 保留**（几十个调用点不回退）。gorhom 的 `keyboardBehavior="interactive"` 只认 `BottomSheetTextInput` 注册的 focus，故 `Input` 内部用 gorhom 公开的 `useBottomSheetInternal(true)` 判断宿主：在 sheet 内渲染 `BottomSheetTextInput`，sheet 外渲染 RN `TextInput`。调用点无感知。

### 4. 单门 + 机器闸

gorhom 的 import 只准出现在 `src/ui/` 的 sheet 门内：`sheetHost.tsx`（宿主 + `SheetList`）、`Input.tsx`（宿主判断）、`_layout` 的 `BottomSheetModalProvider`（ADR-0063 决策 3 的直接 import 豁免，re-export 会致 metro 双实例）。ESLint 闸改为 `GORHOM_SINGLE_DOOR_BAN`，与 `FLASH_LIST_SINGLE_DOOR_BAN` 同形，`pnpm arch:rule-fixtures` 断言。

### 5. 随底座回到 gorhom 的行为

- `contentPanThresholds`（ADR-0144 横滑让位）恢复：市场选择器 34°~50° 死区、≤30° 归 sheet。
- 遮挡判据（ADR-0148）信号源回到 gorhom `animatedPosition`。
- `replaceSheet`：先试 gorhom 动态高下原地换内容；不可行则回到「关闭再呈现」（关闭回调已降到 ~300ms）。由落地票实测定。
- 遮罩色回到自定义 `colors.scrim`；iOS 26 悬浮卡片外观消失（JS 绘制）。

## 考虑过的方案

- **继续修 TrueSheet**：拒绝。5 版原生 patch 后窗口仍 ~335ms，剩余问题在 UIKit 与 RN 触摸处理器的交界，修法是 patch RN 核心。
- **自写 JS sheet（Reanimated 4 + RNGH）**：拒绝。gorhom 加三项配置已达标，自写要重做手势、键盘、测量、列表接力，成本远高于收益。
- **接受 TrueSheet 现状**：大佬否决，「体验太差」。

## 后果

- 去掉一个原生依赖（TrueSheet）：重 prebuild、重编 dev client、重出 TestFlight 包。
- gorhom 停更风险（5.2.14 后无发版）依旧，靠单门控制退出成本。
- 签名活路径（登录 / Enable Trading / 下单确认 / 充提）经 sheet 呈现，换底座后须重跑 testnet QA。
- `apps/mobile/AGENTS.md` 的 sheet、输入框、横滑让位三段同步改写。
