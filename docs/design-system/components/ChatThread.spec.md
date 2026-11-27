---
board: ChatThread
---

# ChatThread 桌面对话视图

窗格卡片切到「对话」时的主体：对话消息、工具调用行、请求卡片和输入框。画板 [ChatThread](../../design/ChatThread.dc.html)，被 [PaneCard](../../../apps/web/src/ui/pane-frame.spec.md) 以 `bare` 方式放进卡片；设计决策 [0028](../../design/decisions/0028-chat-shell-unchanged.md)–[0033](../../design/decisions/0033-chat-generating.md)。还没有代码组件：计划放 `apps/web/src/chat-thread.tsx`，实现时把本规格移到组件旁边并补 `component`。

## 结构

- 根：纵向 flex，铺满父容器；不 `bare` 时自带 `surface-card` 底。
- 消息区：贴底排列、可滚动，内边距 16 / 20，消息间距 14，正文 13 / 20。会话分隔线（`role="separator"`，`line-hair` 两侧线）、用户消息（右对齐气泡，`fill-segment` 底，最大宽 78%）、agent 正文（行内代码 `fill-segment` 底、`accent` 字）、工具调用行（可展开按钮：箭头、类型图标、名称、摘要、完成点）。
- 请求卡片：终端 blocked 时固定在输入框上方，见 [RequestCard](./RequestCard.spec.md)（`platform=desk`）。
- 输入框：圆角 10，`fill-segment` 底加 `line-hair` 细线；多行文本框、说明「⏎ 发送 · ⇧⏎ 换行 · 输入送到同一个终端」、发送按钮（28，`accent` 底）。

## 变体

无。iOS 对话视图是 IOSChat 画板，不复用本组件。

## 状态

- `requestMode`：keys / options

`requestMode` 透传给请求卡片。

## Props 对应

| 画板          | 代码 | 说明                             |
| ------------- | ---- | -------------------------------- |
| `requestMode` | —    | 待实现；透传给 RequestCard       |
| `onTerminal`  | —    | 待实现；请求卡片「在终端中处理」 |
| `bare`        | —    | 待实现；放进卡片时不画自己的表面 |

## Token

- `surface-card`：不 `bare` 时的表面
- `fill-segment`：用户气泡、行内代码底、输入框底
- `line-hair`：会话分隔线、输入框细线
- `fg`：正文
- `fg-muted`：工具名、列表次要文字
- `fg-subtle`：分隔线文字、摘要、输入说明
- `accent`：行内代码、发送按钮底
- `fg-on-accent`：发送按钮图标
- `status-done`：工具调用完成点
- `radius-container`：输入框圆角
- `radius-control`：发送按钮圆角
- `font-mono`：行内代码、票号

## 可访问语义

- 会话分隔线 `role="separator"` 带 `aria-label`。
- 工具调用行是 `button`，`aria-expanded` 表示是否展开；图标 `aria-hidden`。
- 输入框有可见或视觉隐藏的 `label`（「给 claude 发消息」）；发送按钮 `aria-label="发送"`。

## 禁止

- 不另做一套对话外壳：对话视图仍在窗格卡片里（决策 0028）。
- 输入送到同一个终端，不另开会话；发送即接管，不加接管按钮（决策 0012）。
- 不写字面色值。

## 偏差

记在 manifest 的 ChatThread 条目（SIGO-142）：web 还没有对话视图组件，画板 props 无代码对应。
