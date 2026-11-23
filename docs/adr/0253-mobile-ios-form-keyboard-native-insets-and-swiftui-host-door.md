---
status: accepted
date: 2026-11-08
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 0253. mobile iOS 全屏表单键盘避让改走 RN 原生 inset，修 `scrollTo` 夹取，SwiftUI 宿主收单门

Date: 2026-11-08

## Status

Accepted（2026-11-08，大佬拍板「不考虑历史负担，按最佳实践」）。修订 SIGLA-639 / [ADR-0126](./0126-mobile-third-party-dependency-admission-criteria-and-first-batch.md) 中「sheet 外全屏表单的键盘避让只走 `react-native-keyboard-controller`」：iOS 改走 RN 原生，Android 不变。[ADR-0203](./0203-mobile-align-ios-27-native-controls-and-liquid-glass-keep-brand-domain-layer.md) 决策 2 的 SwiftUI 原生控件选型不变，只给宿主加一扇门。票：SIGLA-2153。

## Context

导入钱包页（`underHeader` + `contentInsetAdjustmentBehavior="automatic"`，透明玻璃头）点任一输入框，整块内容上移 116pt 钻进头下，分段控件只移 16pt 压在说明文字上，点别处不恢复。iPhone 17 / iOS 26.5 实测，a11y 坐标：

| | 分段控件 y | 输入框 y | 钱包名 y |
|---|---|---|---|
| 聚焦前 | 132 | 243.7 | 405.7 |
| 聚焦后 | 116 | 127.7 | 289.7 |

同一组合（`FormScrollView` + `automatic`）共 11 屏。两个独立缺陷：

**1. RN `scrollTo` 按 `contentInset` 而不是 `adjustedContentInset` 夹取。** `-[RCTScrollViewComponentView scrollTo:y:animated:]`（RN 0.88；上游 main 同样）的可滚范围下界是 `-contentInset.top`。透明头下 UIKit 把头高加进 `adjustedContentInset`，`contentInset.top` 仍是 0，静止 offset 是 -116；任何 `scrollTo(y: -116)` 都被夹成 0。keyboard-controller 的滚动与 RN 原生键盘避让（`automaticallyAdjustKeyboardInsets` 的 `_keyboardWillChangeFrame`）最终都调这个方法，所以两条路都跳。对照实验：

| 配置 | 聚焦后 |
|---|---|
| keyboard-controller `KeyboardAwareScrollView` | -116 |
| 同上 + `enabled={false}` | -116 |
| core `ScrollView`，无键盘避让、无软键盘 | 不动 |
| core `ScrollView` + `automaticallyAdjustKeyboardInsets`，软键盘在场 | -116 |

起初把锅归给 keyboard-controller 的 offset 基准，换成原生开关后同样 -116，读源码定位到上面这一行。

**2. `@expo/ui` 的 `Host` 默认尊重 safe area。** 内嵌 SwiftUI 控件被滚进玻璃头下时，SwiftUI 把内容推出头区，与 RN 布局脱钩（wrapper 移 -116、控件只移 -16）。与缺陷 1 无关：任何把这类控件滚进头下的场景都会错位。

另有一个旧缺口：keyboard-controller 识别聚焦输入靠 `responder.superview` 的 React tag，本仓原生输入（`SecretInputView` / `PasswordInputView`，ADR-0177）的 superview 不是 React view，拿不到位置，一直没有被滚到键盘上方。

## Decision

### 1. iOS 全屏表单走 RN 原生键盘 inset

`FormScrollView` 按平台分文件（同 `Icon.ios.tsx` 先例），契约在 `formScrollViewProps.ts`：

- **iOS**（`FormScrollView.ios.tsx`）：core `ScrollView` + `automaticallyAdjustKeyboardInsets`。UIKit 键盘通知驱动，只改底部 inset 与相对滚动量；遮挡按滚动容器自身下沿算，吸底 CTA 天然不挡，`bottomOffset` 在 iOS 忽略。
- **Android**（`FormScrollView.tsx`）：keyboard-controller 不变（Android 没有 automatic inset，不受缺陷 1 影响；RN 的原生开关是 iOS-only）。
- `FormScrollViewRef` 收成两端共有的 `ScrollView` 实例；`assureFocusedInputVisible` 全仓零消费，去掉。

### 2. 运行时修正 `scrollTo` 的夹取边界

`modules/sigla-content-scroll` 在模块 `OnCreate` 换掉 `scrollTo:y:animated:` 的实现：夹取边界改用 `adjustedContentInset`，其余交给公开的 `scrollToOffset:animated:`（RTL 修正、滚动事件派发都在里面）。不支持 `scrollToOverflowEnabled`（C++ props 读不到，本仓零使用）。类或方法找不到时静默不装，退回上游行为。

不走 `pnpm patch`：iOS 链预编译 RN 核心（Podfile `RCT_USE_PREBUILT_RNCORE=1`），改 `.mm` 不进包；改成从源码编 RN 会与 Expo 预编译模块混用，有 SIGLA-1694 那类 ABI 错配风险，冷编译也明显变慢。

**移除条件**：上游 `scrollTo:y:animated:` 改按 `adjustedContentInset` 夹取并随 RN 升级进本仓 ⇒ 删 `AdjustedInsetScrollToFix.swift` 与 `OnCreate` 那一行。升 RN 时先核这个方法。

### 3. 原生输入框接 RN 原生避让

`SecretInputView` / `PasswordInputView` 实现 `reactUpdateResponderOffsetForScrollView:`（RN 沿响应链发、`RCTTextInputComponentView` 自带的那条），回填整只输入框 + 16pt 呼吸位的窗口坐标到 `firstResponderFocus`（KVC，免得本 pod 依赖 React 头文件）。共用逻辑在 `KeyboardAvoidanceFocus.swift`。

### 4. SwiftUI 宿主单门

`src/ui/infra/swift-ui-host/SwiftUIHost` 固定 `ignoreSafeArea="all"` 与 App 主题，`src/ui` 里 9 个 SwiftUI 原语全部改用它。内嵌控件的位置只由 RN 布局决定，安全区避让归屏级容器。ESLint `SWIFT_UI_HOST_SINGLE_DOOR_BAN`（error，只禁 `@expo/ui/swift-ui` 的 `Host` 具名导出）+ `12b-swift-ui-host-door` 放行门自身，`pnpm arch:rule-fixtures` 断言。门不进 `ui/index.ts`：屏不该自己托 SwiftUI。

## Consequences

- 11 个透明头表单屏聚焦不再跳；分段控件等 SwiftUI 控件滚进头下与内容同步。
- iOS 上所有 `automatic` inset 滚动容器的 `scrollTo` 都按真实可滚范围夹取（顺带修好 JS 侧 `scrollTo` 到负 offset 被夹成 0 的同类问题）。
- 原生秘密输入框第一次被滚到键盘上方。
- iOS 全屏表单不再有 keyboard-controller 的 16pt `bottomOffset`：单行由 RN 原生加 15pt，原生输入框由 `KeyboardAvoidanceFocus` 加 16pt，多行 RN 输入以光标为准。
- 维护负担：一处运行时方法替换，升 RN 时按移除条件核对。
- 新 Swift 文件 ⇒ 改完要 `pod install` + 重编 native。

## Alternatives considered

| 方案 | 结论 |
|---|---|
| 给 keyboard-controller 打 patch | 否：缺陷在 RN `scrollTo`，库的滚动最终也走它，patch 库修不到 |
| `pnpm patch` react-native 源码 | 否：预编译核心不吃源码改动；改从源码编有 ABI 风险与编译成本 |
| 表单屏不开 `underHeader` | 否：丢 iOS 26 玻璃头，SwiftUI 错位的根因还在 |
| 每个 SwiftUI 原语各自加 `ignoreSafeArea` | 否：新原语会漏，单门 + lint 结构上不可复发 |
