---
component: apps/web/src/ui/message-composer.tsx#MessageComposer
---

# MessageComposer 胶囊消息输入框

Bot 对话底部的消息输入框：浮起的大胶囊，左边「+」，右边麦克风和实心圆形发送按钮。设计决策 [0055](../../../../docs/design/decisions/0055-desktop-macos-native-style.md)，样子见画板 [ChatThread](../../../../docs/design/ChatThread.dc.html) 底部输入框（窗格版，不带「+」和麦克风）；Bot 对话页 [DeskBotChat](../../../../docs/design/DeskBotChat.dc.html) 的输入框待重画。只做展示和按键：发送、附件、语音都经回调交给调用方。

## 结构

- 根：横向 flex，最小高 48，圆角 24（单行时即高度一半；多行增高时保持 24），`surface-popover` 底（web 的 `surface-float`）加 `elevation-rest` 与 0.5px `line-hair` 细环；内边距 6 / 6 / 6 / 10，项间距 8。
- 左「+」（传了 `onAttach` 才有）：36 的圆形按钮，`fill-regular` 底、`fg-muted` 图标。
- 文本框：单行起、随内容增高到 160，字号 body-lg，占位 `fg-subtle`。
- 麦克风（传了 `onVoice` 才有）：同左「+」。
- 发送：36 的实心圆，`fill-primary` 底、`fg-on-primary` 向上箭头。

## 变体

无。终端窗格卡片里的对话输入框是 [ChatThread](./chat-thread.spec.md) 自带的那一个，不复用本组件。

## 状态

- `disabled`：true / false

禁用时文本框和所有按钮禁用、50% 不透明。空白草稿点发送或回车不发送。

## Props 对应

| 画板               | 代码          | 说明                   |
| ------------------ | ------------- | ---------------------- |
| 「给 Iris 发消息」 | `placeholder` | 占位文案由调用方给     |
| 添加附件           | `onAttach`    | 不传就不显示「+」      |
| 按住说话           | `onVoice`     | 不传就不显示麦克风     |
| 发送               | `onSend`      | 交出去掉首尾空白的草稿 |

代码另有 `label`（视觉隐藏的标签）。

## Token

- `surface-popover`：胶囊底
- `elevation-rest`：胶囊细环
- `line-hair`：胶囊 0.5px 细线
- `fill-regular`：圆形图标按钮底
- `fill-strong`：圆形图标按钮悬停底
- `fill-primary`：发送按钮底
- `fg-on-primary`：发送箭头
- `fg`：输入文字
- `fg-muted`：图标
- `fg-subtle`：占位
- `line-focus`：键盘焦点环

## 可访问语义

文本框有视觉隐藏的 `label`（`label` prop）；按钮 `aria-label` 分别是「添加附件」「按住说话」「发送」，图标 `aria-hidden`。⏎ 发送、⇧⏎ 换行，输入法组合中的回车只确认候选。

## 禁止

- 组件里不读对话记录、不直接发网络请求；发送归调用方。
- 发送按钮不用强调色（决策 0055：实心中性圆，跟系统一致）。
- 不写字面色值。

## 偏差

画板发送按钮用 `fg` 底、`surface-canvas` 箭头；代码用语义成对的 `fill-primary` / `fg-on-primary`（web 浅色 #18181B、深色 #EDEDEF，与 `fg` 观感一致，且有对比度闸）。画板输入字号 15，代码取最近的字号档 body-lg（14）。
