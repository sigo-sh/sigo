---
component: apps/mobile/src/ui/patterns/home-tab-bar/HomeTabBar.tsx#HomeTabBar
---

# HomeTabBar 首页原生标签导航

Inbox / Spaces 的页面容器和底部标签栏，按[设计决策 0018](../../../../../../../docs/design/decisions/0018-platform-visual-style.md)对齐 Sigla 的 NativeTabs。

## 结构

局部 ExpoRoot 承载 index（Inbox）和 spaces 两条路由；页面内容由调用方传入。
NativeTabs 使用系统材质、布局、字号、命中区、选中胶囊和切换动效。
iOS 标签页的安全区包含底栏高度，滚动内容消费实际 inset；Android 使用 NativeTabs 的原生安全区避让，不固定导航栏高度。

## 变体

iOS 使用系统 Liquid Glass 和 SF Symbols；较早系统使用其原生标签栏。
Android 使用系统 Material 3 导航和 Material 图标。

## 状态

selected 为 inbox / spaces；标签切换保留页面状态。hidden 隐藏底栏，设置页盖住标签内容时保持容器挂载。
badge 为零不显示；大于 99 显示 99+。

## Props 对应

无独立组件画板；按已确认的设计决策实现。

| 代码 prop           | 说明                                         |
| ------------------- | -------------------------------------------- |
| items               | 标签名、平台原生图标、等你处理计数与读屏说明 |
| selected / onSelect | 与应用外壳双向同步选择，支持推送与终端返回   |
| inbox / spaces      | 两个标签页的内容                             |
| hidden              | 设置页打开时隐藏底栏                         |

## Token

- `fg`：原生选中强调色。
- `surface-canvas`：Android 底栏和 Inbox 背景。
- `surface-grouped`：Spaces 背景。
- `fill-regular`：Android 中性选中指示器。

## 可访问语义

由原生标签栏提供标签角色和选中态；标签读屏名包含等你处理计数。
透明度和减少动态效果由系统控件适配。

## 禁止

- 不自绘选中胶囊，不强制宽高、字号、阴影或玻璃参数。
- iOS 不设置实色底栏背景；不随滚动缩小，不在滚动边缘清掉材质。
- 不让标签路由处理系统扫码、终端或账号 URL；它们由应用外壳处理。
- 不用固定高度给原生标签栏预留空间。

## 偏差

原 IOSInbox 画板中的固定胶囊被大佬确认的设计决策 0018 替代；本次为直接授权修改，未关联 SIGO 票。
