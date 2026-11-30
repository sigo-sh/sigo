---
component: apps/mobile/src/ui/infra/form-scroll-view/FormScrollView.tsx#FormScrollView
---

# FormScrollView 表单滚动容器

统一表单的键盘交互，以及原生标签页底部的滚动留白。

## 结构

ScrollView 包住调用方内容；处于首页原生标签页时，末尾补充系统报告的底部 inset，确保最后一个操作可滚出底栏。

## 变体

iOS 开启 automaticallyAdjustKeyboardInsets；Android 由窗口和壳层避让键盘。

## 状态

普通页面和 iPad 侧栏不补标签栏留白；首页标签页随系统安全区更新留白。

## Props 对应

透传 ScrollViewProps、className、contentContainerClassName 和 ref；bottomOffset 保留现有契约，由壳层负责遮挡处理。

## Token

- `surface-canvas`、`surface-grouped`：背景经调用方的 className 或父页面提供，组件不覆盖页面颜色。

## 可访问语义

滚动区保留原生语义；末尾占位不进入读屏顺序。键盘显示时按钮一次点中，滚动可收起键盘。

## 禁止

- 不写死原生标签栏高度。
- 不在普通表单或终端页附加首页标签栏留白。

## 偏差

无独立组件画板，按设计决策 0018 和现有表单交互实现。
