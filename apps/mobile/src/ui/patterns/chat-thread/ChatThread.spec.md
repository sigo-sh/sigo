---
board: IOSChat
component: apps/mobile/src/ui/patterns/chat-thread/ChatThread.tsx#ChatThread
---

# ChatThread iOS 对话视图

手机上 agent 终端的对话视图主体：玻璃分段控件 `终端 | 对话`、贴底排列的消息、请求卡片和系统输入框。画板 [IOSChat](../../../../../../docs/design/IOSChat.dc.html)，设计决策 [0028](../../../../../../docs/design/decisions/0028-chat-shell-unchanged.md)–[0034](../../../../../../docs/design/decisions/0034-chat-ios.md)。复用 [ChatSurface](../chat/ChatSurface.tsx)（滚动区 + 贴底尾部）和 [ChatComposer](../chat-composer/ChatComposer.tsx)（系统输入框 + 发送键）。只做展示：消息由调用方映射成 `entries`，发送、按键、切页都经回调交出去，组件不读对话记录、不写终端。

## 结构

- 横幅：居中的玻璃分段控件（高 34，胶囊，`GlassBackdrop` 加 `line-glass` 细线），两段各 68 × 28：「终端」（`fg-muted`，点了 `onTerminal`）、「对话」（当前页，`fill-selected` 底、600）。
- 消息区：`ScrollView`，左右 16，消息间距 14，正文 16pt，贴底排列（更早的内容往上滚）；底部让出尾部量到的高度。`entries` 按 `kind` 画：
  - `separator`：「新对话 · 10:12」，两侧 0.5 的 `line-hair` 线，12pt `fg-subtle`。
  - `user`：右对齐气泡，`surface-card-plain` 底，圆角 18，最大宽 80%。
  - `agent`：正文不加气泡；`{ code }` 是行内代码（`fill-key` 底、`accent` 字、等宽 14）。
  - `tools`：工具调用行，高 40（决策 0034），箭头、类型图标（15）、名称（命令等宽）、摘要（截断）、完成点；点了展开 `detail` 原文。
  - `checklist`：标题加清单（完成点、等宽票号、名字）。
- 尾部：请求卡片（左右 12，见 [RequestCard](../request-card/RequestCard.spec.md) `platform=ios`）在上，`ChatComposer`（浮层、向上渐隐、带底部安全区）在下：可选的「附加图片或粘贴截图」键、系统输入框（占位「给 claude 发消息」）、发送键。对话里没有按键栏。

## 变体

无。桌面对话视图是 web 的 [ChatThread](../../../../../web/src/ui/chat-thread.spec.md)。

## 状态

- `requestMode`：options / terminal

`requestMode` 透传给请求卡片：`request.options` 有值是 options，没有是 terminal；不传 `request` 时没有请求卡片。

## Props 对应

| 画板          | 代码              | 说明                                                                                 |
| ------------- | ----------------- | ------------------------------------------------------------------------------------ |
| `requestMode` | `request.options` | 不单列：传了 `options` 是 options，没传是 terminal；`request` 整个不传就没有请求卡片 |

代码另有画板写死在模板里的内容和链接：`entries`（消息）、`request`（请求卡片数据）、`onSend`、`onKey`、`onTerminal`（分段控件「终端」和「在终端处理」）、`onInbox`（「还有 N 个」）、`onAttach`（附加图片键，不传不显示）。

## Token

- `surface-glass`：分段控件玻璃退化色（iOS < 26，经 `GlassBackdrop`）
- `line-glass`：分段控件细线
- `fill-selected`：分段控件当前段
- `surface-card-plain`：用户气泡
- `fill-key`：行内代码底、工具调用行按下
- `line-hair`：会话分隔线
- `fg`：正文
- `fg-muted`：未选中分段、工具图标、清单文字
- `fg-subtle`：分隔线文字、摘要
- `accent`：行内代码
- `status-done`：完成点
- `font-mono`：行内代码、命令名、票号

## 可访问语义

- 分段控件是 `tablist`（读屏名「视图」），两段 `tab`，「对话」`selected`。
- 会话分隔线读屏名是「新对话」。
- 工具调用行是 `button`，`accessibilityState.expanded` 表示是否展开，读屏名拼上摘要和「已完成」。
- 输入框读屏名同占位；发送键「发送」。

## 禁止

- 对话视图里不显示按键栏，输入框就是系统输入框（决策 0034）。
- 不做逐字打字效果（决策 0033）。
- 组件里不读对话记录、不调 `terminal.send`。
- 不写字面色值。

## 偏差

记在 manifest 的 IOSChat 条目：页头（返回、标题、窗格圆点、窗格地图、更多）归屏幕壳，组件只从分段控件开始；输入框沿用 `ChatComposer`，没有画板里的「听写」键（系统键盘自带听写），胶囊是 `surface-float` 实色而不是玻璃，空草稿时发送键置灰（SIGO-142）。
