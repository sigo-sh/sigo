---
board: ChatThread
component: apps/web/src/ui/chat-thread.tsx#ChatThread
---

# ChatThread 桌面对话视图

窗格卡片切到「对话」时的主体：对话消息、工具调用行、请求卡片和输入框。画板 [ChatThread](../../../../docs/design/ChatThread.dc.html)，被 [PaneCard](./pane-card.spec.md) 以 `bare` 方式放进卡片（`chat` 插槽）；设计决策 [0028](../../../../docs/design/decisions/0028-chat-shell-unchanged.md)–[0033](../../../../docs/design/decisions/0033-chat-generating.md)。只做展示：消息由调用方从对话记录（ADR-0012 数据层）映射成 `entries`，发送、按键、切回终端都经回调交出去，组件不读对话记录、不写终端。

## 结构

- 根：纵向 flex，铺满父容器；不 `bare` 时自带 `surface-card` 底。
- 消息区：可滚动，内边距 16 / 20，消息贴底排列（内容超高时仍能滚到最上面），消息间距 14，正文 13 / 20。`entries` 按 `kind` 画：
  - `separator`：会话分隔线（`role="separator"`，`line-hair` 两侧线，「新对话 · 10:12」）。
  - `user`：右对齐气泡，`fill-regular` 底，圆角 24（`radius-bubble`，单行即胶囊），最大宽 78%。
  - `agent`：正文不加气泡；`spans` 里的 `{ code }` 是行内代码（`fill-regular` 底、`radius-inner`、`accent` 字、等宽）。
  - `tools`：工具调用行，高 28，圆角 `radius-row`，可展开按钮：箭头、类型图标（命令 / 文件 / 思考）、名称（命令等宽）、摘要（`fg-subtle`，截断）、完成点（`status-done`）。展开后显示 `detail` 原文。
  - `checklist`：一句标题加清单，每项完成点、等宽票号（宽 64）、名字。
- 请求卡片：传了 `request` 时固定在输入框上方，左右外边距 12，见 [RequestCard](./request-card.spec.md)（`platform=desk`）。
- 输入框：外边距 10 / 12 / 12，[MessageComposer](./message-composer.spec.md) 的浮起胶囊样子（高 44、全圆角、`surface-float` 底加 `elevation-rest` 与 0.5px `line-hair` 细环，决策 0055），窗格里不带「+」和麦克风；单行起的文本框（占位「给 claude 发消息，发送即接管」）、右侧 36 的实心圆发送按钮（`fill-primary` 底、`fg-on-primary` 箭头）；胶囊下方说明「⏎ 发送 · ⇧⏎ 换行 · 输入送到同一个终端」。⏎ 发送、⇧⏎ 换行，输入法组合中的回车只确认候选；空白草稿不发送。

## 变体

无。iOS 对话视图是 IOSChat 画板，对应 mobile 的 [ChatThread](../../../mobile/src/ui/patterns/chat-thread/ChatThread.spec.md)，不复用本组件。

## 状态

- `requestMode`：options / terminal

`requestMode` 透传给请求卡片：`request.options` 有值是 options，没有是 terminal。不传 `request` 时没有请求卡片（终端没在等你）。

## Props 对应

| 画板          | 代码              | 说明                                                                                 |
| ------------- | ----------------- | ------------------------------------------------------------------------------------ |
| `requestMode` | `request.options` | 不单列：传了 `options` 是 options，没传是 terminal；`request` 整个不传就没有请求卡片 |
| `onTerminal`  | `onTerminal`      | 同名同义：请求卡片「在终端中处理」                                                   |
| `bare`        | `bare`            | 同名同义：放进卡片时不画自己的表面                                                   |

代码另有画板写死在模板里的内容：`entries`（消息，画板是固定文案）、`request`（请求卡片数据）、`onSend`（发送输入框文字）、`onKey`（请求卡片上的键或选项）。

## Token

- `surface-card`：不 `bare` 时的表面
- `fill-regular`：用户气泡、行内代码底
- `surface-float`：输入胶囊底
- `elevation-rest`：输入胶囊阴影
- `fill-primary`：发送按钮底
- `fg-on-primary`：发送按钮图标
- `fill-hover`：工具调用行悬停
- `line-hair`：会话分隔线、输入胶囊细环
- `line-focus`：键盘焦点环
- `fg`：正文
- `fg-muted`：工具名、列表次要文字
- `fg-subtle`：分隔线文字、摘要、输入说明
- `accent`：行内代码
- `status-done`：工具调用完成点、清单完成点
- `radius-row`：工具调用行圆角
- `radius-bubble`：用户气泡圆角
- `radius-inner`：行内代码圆角
- `font-mono`：行内代码、命令名、票号

## 可访问语义

- 会话分隔线 `role="separator"` 带 `aria-label`（「新对话」）。
- 工具调用行是 `button`，`aria-expanded` 表示是否展开；图标和完成点 `aria-hidden`，完成写进可读名（「，已完成」）。
- 输入框有视觉隐藏的 `label`（「给 claude 发消息」）；发送按钮 `aria-label="发送"`。

## 禁止

- 不另做一套对话外壳：对话视图仍在窗格卡片里（决策 0028）。
- 输入送到同一个终端，不另开会话；发送即接管，不加接管按钮（决策 0012）。
- 不做逐字打字效果，消息按块追加（决策 0033）。
- 组件里不读对话记录、不调 `terminal.send`；这些归调用方和数据层。
- 不写字面色值。

## 偏差

- 画板已按决策 [0055](../../../../docs/design/decisions/0055-desktop-macos-native-style.md) 改成 macOS 原生风格（胶囊输入框、实心圆发送、气泡圆角 16），代码仍是旧外观；记在 manifest 偏差「0055 新外观未实现」（SIGO-309）。

其余无。画板固定文案改成 `entries` 数据见上面「Props 对应」；真实工作台里 `chatAvailable` 固定为 false、对话视图还进不去，等 ADR-0012 数据层（见 PaneCard 规格）。
