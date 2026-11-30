---
component: apps/mobile/src/ui/infra/swipe-actions/SwipeActions.tsx#SwipeActions
---

# SwipeActions 滑动动作

移动端列表行通过滑动露出快捷操作。

## 结构

前景行包裹调用方内容。两侧动作区显示等宽按钮，每个按钮包含图标与文字。点按先收起前景行，再执行动作。

## 变体

默认由调用方提供前景背景。传入 `surface="sidebar"` 时，前景使用侧栏背景色盖住尚未露出的动作，侧栏颜色缺失时回落画布背景色。

## 状态

收起时仅显示前景行。左滑可露出 `actions`，右滑可露出 `leadingActions`。动作数组为空时对应一侧无动作。

## Props 对应

| 代码             | 说明                                      |
| ---------------- | ----------------------------------------- |
| `actions`        | 左滑时露出的右侧动作，破坏性操作靠右。    |
| `leadingActions` | 右滑时露出的左侧动作，默认无。            |
| `surface`        | 前景底色，支持 `sidebar`。                |
| `testID`         | 根节点标识，动作使用 `${testID}-${key}`。 |
| `children`       | 可滑动的行内容。                          |

## Token

- `surface-sidebar`、`surface-canvas`：侧栏前景及回落颜色。
- `accent`、`status-attention`、`danger`、`fill-regular`、`fill-primary`：动作背景，按 tone 选择。
- `fg-on-accent`、`fg-on-primary`、`fg`：动作图标与文字颜色。

## 可访问语义

动作按钮使用 button 角色和可读的动作名称。调用方提供等效的菜单或读屏动作。

## 禁止

- 不把滑动作为唯一的操作入口。

## 偏差

无独立组件画板。
