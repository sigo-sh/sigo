---
board: RequestCard
---

# RequestCard 请求卡片

终端处于 blocked、等你回复时，在对话视图输入框上方固定的一张琥珀卡片：等待时长、问题文本和回复方式。画板 [RequestCard](../../design/RequestCard.dc.html)，被 [ChatThread](./ChatThread.spec.md)（桌面）和 IOSChat（iOS）复用；设计决策 [0031](../../design/decisions/0031-chat-request-card.md)、[0034](../../design/decisions/0034-chat-ios.md)。还没有代码组件：web 计划放 `apps/web/src/ui/request-card.tsx`，mobile 放 `apps/mobile/src/ui/patterns/request-card/`，实现时把本规格移到组件旁边并补 `component`。

## 结构

- 根：`section aria-label="等你回复"`，`status-attention-dim` 底，一圈 `status-attention-ring`，纵向间距 8。
- 头部：等你处理图标、等待时长（`status-attention`，如「等你回复 · 4 分钟」）、弹性空白、「还有 N 个在等你」（桌面后接 `⌘J` 键帽；iOS 是链回 Inbox 的「还有 N 个」）。
- 问题：一段文字（`status.msg`）。
- 回复区：按键模式是一排键 `1` `2` `3` `⏎` `esc`，桌面后接说明「按键直接送到终端」和右侧「在终端中处理」；选项模式是整行选项按钮，左边小号键位、右边选项文字。任何模式都不高亮选项。

## 变体

- `platform=desk`：圆角 10（`radius-container`），内边距 10 / 12，按键高 26、圆角 6，`surface-card` 底加 `line` 细线；字号 12 / 13。
- `platform=ios`：圆角 22，内边距 12 / 14，按键与选项高 44（命中区）、圆角 12，`fill-key` 底；问题 17pt。

## 状态

- `platform`：desk / ios
- `requestMode`：keys / options

`requestMode=keys` 是 core 不给选项列表时的形态（现在）；`options` 是 core 提供选项以后的形态。

## Props 对应

| 画板          | 代码 | 说明                                       |
| ------------- | ---- | ------------------------------------------ |
| `platform`    | —    | 待实现；web 与 mobile 各一个组件，不传平台 |
| `requestMode` | —    | 待实现；建议由是否传了 `options` 决定      |
| `waited`      | —    | 待实现；建议传等待起点，文案在组件里算     |
| `question`    | —    | 待实现                                     |
| `more`        | —    | 待实现；建议传其余等待数                   |
| `options`     | —    | 待实现                                     |
| `onTerminal`  | —    | 待实现；「在终端中处理」切回终端视图       |

## Token

- `status-attention-dim`：卡片底
- `status-attention-ring`：卡片描边
- `status-attention`：图标、等待时长
- `fg`：问题、按键文字
- `fg-muted`：「还有 N 个」、键帽文字
- `fg-subtle`：说明、选项键位
- `surface-card`：桌面按键与选项底
- `line`：桌面按键描边、键帽描边
- `fill-key`：iOS 按键与选项底
- `accent`：「在终端中处理」
- `radius-container`：桌面卡片圆角
- `radius-control`：桌面按键圆角
- `font-mono`：按键与键位

## 可访问语义

- 根 `section aria-label="等你回复"`；状态图标 `aria-hidden`。
- 按键是 `button`，`aria-label` 写动作（「发送按键 1」「发送回车」「发送 esc」）；选项按钮的可读名是键位加选项文字。
- 「在终端中处理」桌面是按钮、iOS 是链接；`⌘J` 用 `kbd`。

## 禁止

- 不推断、不高亮任何选项（决策 0031，和快速回复一致）。
- 琥珀只用来表示等你处理；按钮不用琥珀填充。
- 不写字面色值。

## 偏差

记在 manifest 的 RequestCard 条目（SIGO-137）：web 和 mobile 都还没有 RequestCard 组件，画板 props 无代码对应。
