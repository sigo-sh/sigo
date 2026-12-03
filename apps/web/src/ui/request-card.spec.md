---
board: RequestCard
component: apps/web/src/ui/request-card.tsx#RequestCard
---

# RequestCard 请求卡片（桌面）

终端处于 blocked、等你回复时，在对话视图输入框上方固定的一张琥珀卡片：等待时长、问题文本和回复方式。画板 [RequestCard](../../../../docs/design/RequestCard.dc.html) 的 `platform=desk`，被 [ChatThread](./chat-thread.spec.md) 复用；iOS 是 mobile 的 [RequestCard](../../../mobile/src/ui/patterns/request-card/RequestCard.spec.md)。设计决策 [0031](../../../../docs/design/decisions/0031-chat-request-card.md)。

## 结构

- 根：`section aria-label="等你回复"`，`status-attention-dim` 底，一圈 `status-attention-ring`，圆角 12（`radius-card`），内边距 10 / 12 / 12，纵向间距 8。
- 头部（12 / 16）：等你处理图标、等待时长（`status-attention`，「等你回复 · 4 分钟」，按 `waitedSince` 与 `now` 算）、弹性空白、「还有 N 个在等你」加 `⌘J` 胶囊键帽（`fill-regular` 底，`others` 为 0 时不画）。
- 问题：一段文字（13 / 20，500）。
- 回复区：选项模式是整行胶囊选项按钮（高 32、全圆角、`surface-float` 底加 `elevation-rest` 与 0.5px `line-hair` 细环），左边小号等宽键位、右边选项文字（单行省略）；终端模式不出按钮，只有一行说明「选项在终端里，去终端看清再回」（12 / 16，`fg-subtle`）。两种模式末尾都是右对齐的胶囊文字按钮「在终端中处理」（`accent`）。任何模式都不高亮选项，也不出光秃的 `1` `2` `3` `⏎` `esc` 按键（决策 [0057](../../../../docs/design/decisions/0057-mobile-inbox-cards-match-desktop.md)）。

## 变体

- `platform=desk`：本组件。
- `platform=ios`：mobile 的 RequestCard，web 不画。

## 状态

- `platform`：desk / ios
- `requestMode`：options / terminal

`requestMode=terminal` 是拿不到选项正文时的形态（现在）；`options` 是拿到选项列表以后的形态（SIGO-320）。代码由有没有传 `options` 决定，根上的 `data-request-mode` 写出当前取值。

## Props 对应

| 画板          | 代码                  | 说明                                                                          |
| ------------- | --------------------- | ----------------------------------------------------------------------------- |
| `platform`    | —                     | web 与 mobile 各一个组件，不传平台；本组件固定 `desk`                         |
| `requestMode` | `options`             | 传了 `options` 是 options，不传是 terminal                                    |
| `waited`      | `waitedSince` + `now` | 传等待起点和当前时刻，「等你回复 · N 分钟」在组件里算（不到一分钟写「刚刚」） |
| `question`    | `question`            | 同名同义                                                                      |
| `more`        | `others`              | 传其余等待数，文案在组件里拼；0 时整段不画                                    |
| `options`     | `options`             | 同名；`{ key, text }`，点选项把 `key` 交给 `onKey`                            |
| `onTerminal`  | `onTerminal`          | 同名同义：「在终端中处理」切回终端视图                                        |

代码另有 `onKey`：选项模式交出选项的 `key`；终端模式没有按键。现有代码仍是按键模式，跟进见 SIGO-319。

## Token

- `status-attention-dim`：卡片底
- `status-attention-ring`：卡片描边
- `status-attention`：图标、等待时长
- `fg`：问题、选项文字
- `fg-muted`：「还有 N 个」、键帽文字
- `fg-subtle`：说明、选项键位
- `surface-float`：选项底
- `elevation-rest`：选项阴影
- `fill-regular`：`⌘J` 键帽底
- `fill-hover`：选项、「在终端中处理」悬停
- `line-hair`：选项细环
- `line-focus`：键盘焦点环
- `accent`：「在终端中处理」
- `radius-card`：卡片圆角
- `font-mono`：键位

## 可访问语义

- 根 `section aria-label="等你回复"`；状态图标 `aria-hidden`。
- 选项按钮的可读名是键位加选项文字（「2 先等我在 Android 上测完」）。
- 「在终端中处理」是按钮；`⌘J` 用 `kbd`。

## 禁止

- 不推断、不高亮任何选项（决策 0031，和快速回复一致）。
- 琥珀只用来表示等你处理；按钮不用琥珀填充。
- 组件不直接写终端，选项的键经 `onKey` 交给调用方。
- 不写字面色值。

## 偏差

- 画板已按决策 [0055](../../../../docs/design/decisions/0055-desktop-macos-native-style.md) 改成 macOS 原生风格（胶囊选项、卡片圆角 12），代码仍是旧外观；记在 manifest 偏差「0055 新外观未实现」（SIGO-309）。

其余：`⌘J` 键帽沿用组件库 `Kbd`（`fill-regular` 底），与窗格等你回复条一致。
