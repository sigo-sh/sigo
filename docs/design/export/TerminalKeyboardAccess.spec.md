<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# Web · 终端键盘入口与退出（TerminalKeyboardAccess）

- 源码：[TerminalKeyboardAccess.dc.html](../TerminalKeyboardAccess.dc.html)
- 源码哈希：`sha256:22a8413fd1afbcf9`
- 页面标题：终端键盘入口与退出
- 分组：Desktop / Web
- 预览尺寸：1440 × 900
- 主题：dark / light

## 状态表

画板属性（画布属性编辑器里的 `data-props`）：

| 属性 | 类型 | 取值 | 默认 |
| --- | --- | --- | --- |
| `theme` | 枚举 | dark / light | "dark" |
| `platform` | 枚举 | desktop / web | "web" |
| `state` | 枚举 | uncalibrated / testing / notReceived / received / ready / input / output / menu | "uncalibrated" |

manifest 记录（`docs/design/manifest.json`）：

| 状态 | 平台 | 实现 | 偏差 |
| --- | --- | --- | --- |
| platform=web，state=uncalibrated / testing / notReceived / received / ready / input / output / menu | web | partial | 6 |
| platform=desktop，state=ready / input / output / menu | desktop | partial | 5 |

状态截图（运行 `pnpm design:render TerminalKeyboardAccess` 生成到 `docs/design/export/TerminalKeyboardAccess/`，2×，不提交）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| platform=web，state=uncalibrated | dark | `TerminalKeyboardAccess/platform-web__state-uncalibrated.dark.png` |
| platform=web，state=uncalibrated | light | `TerminalKeyboardAccess/platform-web__state-uncalibrated.light.png` |
| platform=web，state=testing | dark | `TerminalKeyboardAccess/platform-web__state-testing.dark.png` |
| platform=web，state=testing | light | `TerminalKeyboardAccess/platform-web__state-testing.light.png` |
| platform=web，state=notReceived | dark | `TerminalKeyboardAccess/platform-web__state-notReceived.dark.png` |
| platform=web，state=notReceived | light | `TerminalKeyboardAccess/platform-web__state-notReceived.light.png` |
| platform=web，state=received | dark | `TerminalKeyboardAccess/platform-web__state-received.dark.png` |
| platform=web，state=received | light | `TerminalKeyboardAccess/platform-web__state-received.light.png` |
| platform=web，state=ready | dark | `TerminalKeyboardAccess/platform-web__state-ready.dark.png` |
| platform=web，state=ready | light | `TerminalKeyboardAccess/platform-web__state-ready.light.png` |
| platform=web，state=input | dark | `TerminalKeyboardAccess/platform-web__state-input.dark.png` |
| platform=web，state=input | light | `TerminalKeyboardAccess/platform-web__state-input.light.png` |
| platform=web，state=output | dark | `TerminalKeyboardAccess/platform-web__state-output.dark.png` |
| platform=web，state=output | light | `TerminalKeyboardAccess/platform-web__state-output.light.png` |
| platform=web，state=menu | dark | `TerminalKeyboardAccess/platform-web__state-menu.dark.png` |
| platform=web，state=menu | light | `TerminalKeyboardAccess/platform-web__state-menu.light.png` |
| platform=desktop，state=ready | dark | `TerminalKeyboardAccess/platform-desktop__state-ready.dark.png` |
| platform=desktop，state=ready | light | `TerminalKeyboardAccess/platform-desktop__state-ready.light.png` |
| platform=desktop，state=input | dark | `TerminalKeyboardAccess/platform-desktop__state-input.dark.png` |
| platform=desktop，state=input | light | `TerminalKeyboardAccess/platform-desktop__state-input.light.png` |
| platform=desktop，state=output | dark | `TerminalKeyboardAccess/platform-desktop__state-output.dark.png` |
| platform=desktop，state=output | light | `TerminalKeyboardAccess/platform-desktop__state-output.light.png` |
| platform=desktop，state=menu | dark | `TerminalKeyboardAccess/platform-desktop__state-menu.dark.png` |
| platform=desktop，state=menu | light | `TerminalKeyboardAccess/platform-desktop__state-menu.light.png` |

## 共享组件

- **DeskShell**（platform={{platform}}，theme={{theme}}）
- **TerminalViewport**（theme={{theme}}，state=latest）

## Token

`--accent`、`--elevation-lift`、`--elevation-modal`、`--elevation-overlay`、`--fg`、`--fg-muted`、`--fg-on-accent`、`--fg-subtle`、`--fill-faint`、`--fill-regular`、`--fill-scrim`、`--fill-selected`、`--font-sans`、`--line-focus`、`--line-hair`、`--line-overlay`、`--radius-container`、`--radius-group`、`--radius-overlay-item`、`--radius-pane`、`--radius-panel`、`--surface-card`、`--surface-ground`、`--surface-popover`、`--surface-terminal`

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- 组件 **DeskShell**
- section
  - header
    - h1 “zsh”
  - div role=“{{outputRole}}” aria-label=“{{outputLabel}}”
    - 组件 **TerminalViewport**
  - nav aria-label=“终端工具栏”
    - button aria-label=“窗格菜单” aria-expanded=“{{menuExpanded}}” type=“button” “窗格菜单”
  - p
    - 若 `{{needsCalibration}}` “进入前先试按退出快捷键。校准期间可以查看输出。”
    - 若 `{{canEnter}}`
      - “按”
      - kbd “Enter”
      - “输入。输入时按”
      - kbd “{{exitKey}}”
      - “返回输出区。按”
      - kbd “Tab”
      - “可继续访问窗格工具栏。”
    - 若 `{{inputActive}}`
      - “正在终端中输入。按”
      - kbd “{{exitKey}}”
      - “返回输出区。”
  - 若 `{{needsCalibration}}`
    - button type=“button” “校准退出键”
  - 若 `{{canEnter}}`
    - button type=“button” “进入终端输入”
    - 若 `{{isWeb}}`
      - button type=“button” “重新校准退出键”
  - 若 `{{menuOpen}}`
    - div role=“menu” aria-label=“窗格菜单”
      - button role=“menuitem” type=“button” “展开窗格”
      - button role=“menuitem” type=“button” “字号”
      - button role=“menuitem” type=“button” “关闭窗格（保留运行）”
      - button role=“menuitem” type=“button” “结束终端”
- 若 `{{calibrationOpen}}`
  - section role=“dialog” aria-modal=“true”
    - h2 “校准退出快捷键”
    - p “在下方区域试按退出组合。确认它可用后，才会启用终端键盘输入。”
    - div role=“region” aria-label=“试按退出组合”
      - kbd “{{testCombination}}”
    - p role=“status” “{{calibrationStatus}}”
    - button type=“button” “取消，继续查看”
    - 若 `{{calibrationReceived}}`
      - button type=“button” “保存退出快捷键”
    - 若 `{{calibrationFailed}}`
      - button type=“button” “试按另一个组合”

## 文案

### 模板

- “zsh”
- “终端工具栏”
- “窗格菜单”
- “进入前先试按退出快捷键。校准期间可以查看输出。”
- “按”
- “Enter”
- “输入。输入时按”
- “返回输出区。按”
- “Tab”
- “可继续访问窗格工具栏。”
- “正在终端中输入。按”
- “返回输出区。”
- “校准退出键”
- “进入终端输入”
- “重新校准退出键”
- “展开窗格”
- “字号”
- “关闭窗格（保留运行）”
- “结束终端”
- “校准退出快捷键”
- “在下方区域试按退出组合。确认它可用后，才会启用终端键盘输入。”
- “试按退出组合”
- “取消，继续查看”
- “保存退出快捷键”
- “试按另一个组合”

### 脚本（默认数据与按状态切换的文案）

- “Ctrl + Shift + F12”
- “已收到组合。确认浏览器、系统和辅助技术未执行其他操作后再保存。”
- “未收到组合。可能已由系统、浏览器或辅助技术处理。试按另一个组合，或返回输出区。”
- “等待在此区域试按。”
- “终端输入”
- “终端输出”
- “Shift + Escape”
