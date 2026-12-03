---
id: 0018
title: 各端视觉风格
group: 视觉
date: 2026-11
---

# 0018 各端视觉风格

## 背景

Desktop / Web、iOS、Android 各有平台习惯。

## 决定

Desktop / Web 的外壳走 Linear 式克制风格（2026-12-03 起由 [0055](./0055-desktop-macos-native-style.md) 替代为对齐 macOS 原生风格），窗格是卡片（见「窗格卡片」各决策）；iOS 贴 iOS 27（悬浮玻璃标签栏、大标题、inset grouped）；Android 按 Material 3。深色为主，可切浅色。

### 首页底部导航（2026-11-30 补充）

大佬明确要求「不用考虑任何历史负担，完全对齐 Sigla」。Inbox / Spaces 底部导航采用 Sigla 当前的系统原生标签栏方案（`expo-router/native-tabs`），允许为此迁移导航容器；现有自绘胶囊的尺寸、布局与样式不构成兼容约束。

- iOS 的玻璃材质、选中胶囊、按压与切换动效、字号、尺寸和布局交给系统；不继续使用「玻璃背板 + 自绘标签」组合。
- iOS 图标采用 SF Symbols；选中强调色对齐 Sigla 的中性前景色，选中与未选中的区分由系统胶囊承担。这是首页原生标签栏对品牌靛蓝规则的局部例外。
- 对齐 Sigla 当前配置：滚动时不缩小标签栏（`minimizeBehavior="never"`）；iOS 不指定实色标签栏背景，不在滚动边缘隐藏材质（`disableTransparentOnScrollEdge`）。
- Android 采用系统 Material 3 底部导航；运行于不支持 Liquid Glass 的 iOS 时采用该系统的原生标签栏，无需保留旧自绘版本。

以上决定针对首页底部导航；不将 Sigla 的业务入口或搜索标签带入 Sigo。

## 理由

原 README 未单列理由。

首页底部导航补充：仅替换玻璃背板不能得到 Sigla 的整套系统交互。原生标签栏统一承担材质、选中态与动效，避免逐项仿制系统外观。

## 被替代的旧决定

无。

首页底部导航不再要求保持现有固定尺寸、自绘选中胶囊和靛蓝选中态；组件规格随实现更新，原画板待同步，以本补充决定为准。

## 对应检查规则

首页导航由 `HomeTabBar.test.tsx` 检查系统材质配置、角标、标签选择同步与深链边界；`FormScrollView.test.tsx` 检查底部留白。原生效果与切换行为通过移动端验收取证。
