---
status: accepted
date: 2026-11-21
supersedes: []
amends:
  - 0114-mobile-theme-preference-and-single-token-source
superseded_by: []
amended_by: []
codified_in:
  - apps/mobile/src/boot/RootLayout.tsx
  - apps/mobile/AGENTS.md
---

# 0367. 状态栏样式走 view-controller-based，由主题驱动的原生 `statusBarStyle` 下发

## Status

Accepted（2026-11-21，SIG-254）。修订 [0114-mobile-theme-preference-and-single-token-source](./0114-mobile-theme-preference-and-single-token-source.md) §6。

## 背景

[0114](./0114-mobile-theme-preference-and-single-token-source.md) §6 的原决定是：`Info.plist` 的
`UIViewControllerBasedStatusBarAppearance` 留 Expo 默认的 `false`，状态栏样式由 app 级
`<StatusBar>`（expo-status-bar）单点控制，per-screen `statusBarStyle` 视为 no-op、不许加。

这条路的实际执行者是 RN 转调的 `UIApplication.setStatusBarStyle`——iOS 9 起已废弃的全局 API。
iOS 26 上它不再可靠：样式只在 React 组件重渲时下发；App 从挂起恢复、或系统先按 light 内容
给状态栏定档时，这次下发会丢，状态栏停在 dark-content。现象是深色主题下黑字压在 `#030303`
背景上（SIG-254 截图），浅色主题看不出、显式切主题也不一定复现。

## 决定

1. `apps/mobile/app.json` 的 `ios.infoPlist` 显式写 `UIViewControllerBasedStatusBarAppearance: true`。
2. 状态栏样式唯一来源 = root Stack 的 `screenOptions.statusBarStyle`：dark → `"light"`，
   light → `"dark"`。它随主题 store 重算，由 react-native-screens 交给当前
   `UIViewController` 的 `preferredStatusBarStyle`。
3. 恒暗底的屏（`scan` / `pair/[pairingId]`）在各自路由上覆盖成 `"light"`。
4. 不再使用 expo-status-bar / RN `<StatusBar>`：VC-based 下它在 iOS 是 no-op 并打警告，
   直接依赖已移除（expo-router 的传递依赖与原生 pod 不受影响）。

## 考虑过的选项

- **保留 `<StatusBar>` 单点控制**：即 0114 §6 原决定。废弃 API 在 iOS 26 的失效方式不可控，
  且没法按屏覆盖（相机屏要浅色）。
- **加 `statusBarStyle` 但不动 Info.plist**：看着像修好，实际 no-op（react-native-screens
  会 `RCTLogError` 要求把该键改成 `YES`）。
- **每个屏各写一遍 `statusBarStyle`**：能工作，但主题只有两档，散落逐屏声明必然漏改；
  root Stack 一处按主题给、个别屏例外覆盖即可。

## 后果

- 主题切换、回前台、冷启进暗色三种路径都由 UIKit 重算，不再依赖 RN 的时序。
- 新增屏默认跟随主题；只有恒暗底的屏需要显式覆盖 `statusBarStyle`。
- `UIViewControllerBasedStatusBarAppearance` 属原生配置，改它必须重新出包（OTA 推不到）。
- 需要该键为 `true` 的其它原生行为（状态栏隐藏等）今后一并走 VC 路径，不再回 RN 组件。
