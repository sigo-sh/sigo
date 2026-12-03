---
component: apps/web/src/ui/button.tsx#Button
---

# Button 按钮

组件库通用按钮，工作台、设置、对话卡片里的所有动作按钮都用它。没有专属画板；形状按设计决策 [0055](../../../../docs/design/decisions/0055-desktop-macos-native-style.md)（桌面对齐 macOS 原生风格）取胶囊形，画板见 [DeskShell](../../../../docs/design/DeskShell.dc.html) 与 [BotDecisionCard](../../../../docs/design/BotDecisionCard.dc.html)。

## 结构

- 根：`button`，横向 flex 居中，`font-medium`，不换行。
- 左图标（`leftIcon`）或加载中的 `Spinner`、文字、右图标（`rightIcon`）。
- 尺寸：`small` 高 26、`regular` 高 34、`large` 高 40；左右内边距 10 / 14 / 18。`iconOnly` 时是同高的正圆。
- 圆角：一律 `rounded-capsule`（胶囊，高度一半，决策 0056），不提供圆角变体。

## 变体

- `variant`：accent / primary / secondary / outline / ghost / link / destructive（词表来自 `@sigo/design-tokens` 的 `BUTTON_VARIANTS`）。
- `size`：small / regular / large。

## 状态

- `disabled`：true / false
- `loading`：true / false

禁用时整体 50% 不透明、不响应指针；加载中左图标换成 `Spinner`、隐藏右图标、`aria-busy`。按下时下移 1px（带 `aria-haspopup` 的触发器除外）。

## Props 对应

| 画板 | 代码      | 说明                         |
| ---- | --------- | ---------------------------- |
| —    | `variant` | 无画板；外观词表见上「变体」 |

## Token

- `accent`：accent 变体底
- `fg-on-accent`：accent 变体文字
- `fill-primary`：primary 变体底
- `fg-on-primary`：primary 变体文字
- `fill-regular`：secondary 变体底
- `fill-strong`：outline / ghost 悬停底
- `line`：outline 描边
- `danger`：destructive 底
- `fg-on-danger`：destructive 文字
- `line-focus`：键盘焦点环
- `radius-capsule`：胶囊圆角

## 可访问语义

原生 `button`；`iconOnly` 时调用方必须给 `aria-label`。加载中 `aria-busy="true"` 且禁用。焦点环只在键盘聚焦时出现。

## 禁止

- 壳里不再手写按钮样式，也不在调用处用 `rounded-*` 覆盖形状。
- 不写字面色值。

## 偏差

无。
