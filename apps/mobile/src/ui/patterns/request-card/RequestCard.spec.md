---
board: RequestCard
component: apps/mobile/src/ui/patterns/request-card/RequestCard.tsx#RequestCard
---

# RequestCard 请求卡片（iOS）

终端处于 blocked、等你回复时，在对话视图输入框上方固定的一张琥珀卡片。画板 [RequestCard](../../../../../../docs/design/RequestCard.dc.html) 的 `platform=ios`，被 mobile 的 [ChatThread](../chat-thread/ChatThread.spec.md)（IOSChat）复用；桌面是 web 的 [RequestCard](../../../../../web/src/ui/request-card.spec.md)。设计决策 [0031](../../../../../../docs/design/decisions/0031-chat-request-card.md)、[0034](../../../../../../docs/design/decisions/0034-chat-ios.md)。

## 结构

- 根：读屏名「等你回复」，`status-attention-dim` 底，0.5 的 `status-attention-ring` 细线，圆角 22（`grouped`），内边距 12 / 14 / 14，纵向间距 8。
- 头部（13 / 18）：等你处理图标、等待时长（`status-attention`，600，按 `waitedSince` 与 `now` 算）、弹性空白、链回 Inbox 的「还有 N 个」（`others` 为 0 时不画）。
- 问题：17 / 22，600。
- 回复区：选项模式是整行选项按钮（最小高 44、圆角 12、`fill-key` 底），左边等宽键位、右边 17pt 选项文字（单行省略），按下时 `fill-key-active`；终端模式不出按钮，只有一行说明「选项在终端里，去终端看清再回」（15 / 20，`fg-muted`）。两种模式末尾都是链接「在终端处理」（`accent`，高 44）。任何模式都不高亮选项，也不出光秃的 `1` `2` `3` `⏎` `esc` 按键（决策 [0057](../../../../../../docs/design/decisions/0057-mobile-inbox-cards-match-desktop.md)）。

## 变体

- `platform=ios`：本组件。
- `platform=desk`：web 的 RequestCard，mobile 不画。

## 状态

- `platform`：desk / ios
- `requestMode`：options / terminal

由有没有传 `options` 决定 `requestMode`：拿不到选项正文时是 terminal（现在），拿到以后是 options（SIGO-320）。

## Props 对应

| 画板          | 代码                  | 说明                                                         |
| ------------- | --------------------- | ------------------------------------------------------------ |
| `platform`    | —                     | web 与 mobile 各一个组件，不传平台；本组件固定 `ios`         |
| `requestMode` | `options`             | 传了 `options` 是 options，不传是 terminal                   |
| `waited`      | `waitedSince` + `now` | 传等待起点和当前时刻，文案在组件里算（不到一分钟写「刚刚」） |
| `question`    | `question`            | 同名同义                                                     |
| `more`        | `others` + `onInbox`  | 传其余等待数，文案在组件里拼；点了回调 `onInbox` 跳回 Inbox  |
| `options`     | `options`             | 同名；`{ key, text }`，点选项把 `key` 交给 `onKey`           |
| `onTerminal`  | `onTerminal`          | 同名同义：「在终端处理」切到终端页                           |

代码另有 `onKey`：选项模式交出选项的 `key`；终端模式没有按键。现有代码仍是按键模式，跟进见 SIGO-319。

## Token

- `status-attention-dim`：卡片底
- `status-attention-ring`：卡片描边
- `status-attention`：图标、等待时长
- `fg`：问题、选项文字
- `fg-muted`：「还有 N 个」
- `fg-subtle`：选项键位
- `fill-key`：选项底
- `fill-key-active`：选项按下
- `accent`：「在终端处理」
- `font-mono`：键位

## 可访问语义

- 根读屏名「等你回复」；状态图标对读屏隐藏。
- 选项按钮的读屏名是键位加选项文字。
- 「还有 N 个」和「在终端处理」是 `link`。选项与「在终端处理」都是 44 命中区。

## 禁止

- 不推断、不高亮任何选项（决策 0031）。
- 琥珀只用来表示等你处理；按钮不用琥珀填充。
- 组件不直接写终端，选项的键经 `onKey` 交给调用方。
- 不写字面色值。

## 偏差

无。
