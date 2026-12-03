---
component: apps/mobile/src/ui/patterns/chat-composer/ChatComposer.tsx#ChatComposer
---

# ChatComposer 胶囊输入栏

手机底部通用的胶囊输入栏：多行输入、发送 / 停止二态，可选附件 chip、附件键、胶囊上方附加区（终端按键栏）和「显示 / 收起终端按键」入口。对话页 [ChatThread](../chat-thread/ChatThread.spec.md) 与终端页 [IOSTerminal](../../../../../../docs/design/IOSTerminal.dc.html) 共用；终端页用法见 [TerminalKeyBar](../terminal-key-bar/TerminalKeyBar.spec.md)。

## 结构

- 根：纵向间距 10；`float`（默认）时左右 `gutter`、上 20、底部安全区，并从 `fadeColor`（默认屏底色）向上渐隐；`inline` 时只有胶囊。
- 可选 `header`：胶囊上方的附加区，终端页放按键栏。
- 可选附件 chip：36 高胶囊，文件名、大小 / 状态、移除键；错误态描红。
- 输入行：胶囊（最小高 48、圆角 24、`surface-float` 底、左右内边距 16 / 6）内依次是可选附件键或系统动作、多行输入、可选「显示终端按键」键、发送键；`busy` 时发送键让位给胶囊外的圆形停止键。
- 发送键：36 圆，`fill-primary` 底、`fg-on-primary` 箭头；仅空草稿 / 未就绪禁用时换 `fill-strong` 底、`fg-disabled` 箭头；`sending` 时保持 `fill-primary` 底并换成同尺寸转圈，避免转圈落在 `fill-strong` 上对比不足。
- 「显示 / 收起终端按键」：36 圆；展开时 `fill-key-active` 底，收起时透明。它和发送键都是 36 视觉尺寸，命中区经 `hitSlopFor(36)` 补到 44。

## 变体

- `placement=float / inline`
- `busy`：发送键换成停止键
- `sending`：发送键转圈，禁止重复发送

## 状态

- 空草稿 / 有草稿：空草稿且不允许空发送时发送键禁用。
- `ready=false`：发送键置灰，输入框仍可编辑。
- `locked`：输入框清空且不可编辑。
- `readOnly`：草稿原样保留、不可编辑、不可发送；终端已失效但还有草稿时用它，让用户能核对内容。
- `attachment`：有附件时显示 chip；`invalid` 时描红。
- `keysExpanded`：终端按键入口的读屏状态与底色。

## Props 对应

| 画板（IOSTerminal） | 代码                             | 说明                                                   |
| ------------------- | -------------------------------- | ------------------------------------------------------ |
| `回复` 标签         | `placeholder`                    | 同时作为输入框读屏名                                   |
| `placeholder`       | `placeholder`                    | 画板写「回复，⏎ 发送」，终端页改用「回复」，回车只换行 |
| `附加图片` 键       | `leadingAction` / `onPickUpload` | 终端放系统粘贴控件，通用附件操作沿用 `onPickUpload`    |
| `显示终端按键` 键   | `onToggleKeys`                   | 终端页传入；展开后由 `header` 放按键栏                 |
| `听写` 键           | —                                | 不做，交给系统键盘（SIGO-142）                         |
| `发送` 键           | `onSend`                         | 同名同义                                               |
| `{{keys}}` 按键栏   | `header`                         | 由调用方放 `TerminalKeyBar`                            |

## Token

- `surface-float`：胶囊底
- `surface-card`：附件 chip 底
- `fill-primary` / `fill-strong` / `fill-regular`：发送、禁用、停止与附件键底
- `fill-key-active`：展开态按键入口底
- `fg` / `fg-muted` / `fg-subtle` / `fg-disabled` / `fg-on-primary`：文字、图标与禁用态
- `danger`：附件错误
- `text-title` / `text-body` / `text-label`：输入与辅助文字

## 可访问语义

- 输入框读屏名取 `placeholder`；附件键、移除键、终端按键键、发送键、停止键都是 `button`，读屏名写动作。
- 终端按键键报 `expanded`；发送中读屏名「正在发送」/「正在接管」，并报 `disabled`。
- 空草稿、`ready=false`、`sending` 时发送键报 `disabled`。

## 禁止

- 不判断发送结果、不直接写终端；发不发、停不停由调用方决定。
- 不在终端输入里做附件或听写的空按钮。
- 不写字面色值；视觉值只走 token。

## 偏差

- 胶囊是 `surface-float` 实色，不上海报画板的 Liquid Glass；与 IOSChat 的既定取舍一致（SIGO-142）。
- 终端页只提供系统粘贴，听写交给系统键盘，占位不写「⏎ 发送」。见 manifest 的 IOSTerminal 偏差（SIGO-206、SIGO-270）。

终端宿主可以读取原生输入框选区，在专用系统粘贴键插入文本后设置光标位置。输入栏继续沿用原生文本编辑与选择行为。
