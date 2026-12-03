<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# Desktop · 快捷键编辑器（DeskKeyboardSettings）

- 源码：[DeskKeyboardSettings.dc.html](../DeskKeyboardSettings.dc.html)
- 源码哈希：`sha256:f1b3d212e245c0da`
- 页面标题：快捷键编辑器
- 分组：Desktop / Web
- 预览尺寸：720 × 680
- 主题：dark / light

## 状态表

画板属性（画布属性编辑器里的 `data-props`）：

| 属性 | 类型 | 取值 | 默认 |
| --- | --- | --- | --- |
| `theme` | 枚举 | dark / light | "dark" |
| `platform` | 枚举 | desktop / web | "desktop" |
| `state` | 枚举 | list / recording / position / conflict / terminalConflict / protected / unavailable / disabled / terminal / layoutConflict | "list" |

manifest 记录（`docs/design/manifest.json`）：

| 状态 | 平台 | 实现 | 偏差 |
| --- | --- | --- | --- |
| platform=desktop，state=list / recording / position / conflict / terminalConflict / protected / unavailable / disabled / terminal / layoutConflict | desktop | partial | 5 |
| platform=web，state=list / recording / position / conflict / protected / unavailable / disabled / terminal / layoutConflict | web | partial | 3 |

状态截图（运行 `pnpm design:render DeskKeyboardSettings` 生成到 `docs/design/export/DeskKeyboardSettings/`，2×，不提交）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| platform=desktop，state=list | dark | `DeskKeyboardSettings/platform-desktop__state-list.dark.png` |
| platform=desktop，state=list | light | `DeskKeyboardSettings/platform-desktop__state-list.light.png` |
| platform=desktop，state=recording | dark | `DeskKeyboardSettings/platform-desktop__state-recording.dark.png` |
| platform=desktop，state=recording | light | `DeskKeyboardSettings/platform-desktop__state-recording.light.png` |
| platform=desktop，state=position | dark | `DeskKeyboardSettings/platform-desktop__state-position.dark.png` |
| platform=desktop，state=position | light | `DeskKeyboardSettings/platform-desktop__state-position.light.png` |
| platform=desktop，state=conflict | dark | `DeskKeyboardSettings/platform-desktop__state-conflict.dark.png` |
| platform=desktop，state=conflict | light | `DeskKeyboardSettings/platform-desktop__state-conflict.light.png` |
| platform=desktop，state=terminalConflict | dark | `DeskKeyboardSettings/platform-desktop__state-terminalConflict.dark.png` |
| platform=desktop，state=terminalConflict | light | `DeskKeyboardSettings/platform-desktop__state-terminalConflict.light.png` |
| platform=desktop，state=protected | dark | `DeskKeyboardSettings/platform-desktop__state-protected.dark.png` |
| platform=desktop，state=protected | light | `DeskKeyboardSettings/platform-desktop__state-protected.light.png` |
| platform=desktop，state=unavailable | dark | `DeskKeyboardSettings/platform-desktop__state-unavailable.dark.png` |
| platform=desktop，state=unavailable | light | `DeskKeyboardSettings/platform-desktop__state-unavailable.light.png` |
| platform=desktop，state=disabled | dark | `DeskKeyboardSettings/platform-desktop__state-disabled.dark.png` |
| platform=desktop，state=disabled | light | `DeskKeyboardSettings/platform-desktop__state-disabled.light.png` |
| platform=desktop，state=terminal | dark | `DeskKeyboardSettings/platform-desktop__state-terminal.dark.png` |
| platform=desktop，state=terminal | light | `DeskKeyboardSettings/platform-desktop__state-terminal.light.png` |
| platform=desktop，state=layoutConflict | dark | `DeskKeyboardSettings/platform-desktop__state-layoutConflict.dark.png` |
| platform=desktop，state=layoutConflict | light | `DeskKeyboardSettings/platform-desktop__state-layoutConflict.light.png` |
| platform=web，state=list | dark | `DeskKeyboardSettings/platform-web__state-list.dark.png` |
| platform=web，state=list | light | `DeskKeyboardSettings/platform-web__state-list.light.png` |
| platform=web，state=recording | dark | `DeskKeyboardSettings/platform-web__state-recording.dark.png` |
| platform=web，state=recording | light | `DeskKeyboardSettings/platform-web__state-recording.light.png` |
| platform=web，state=position | dark | `DeskKeyboardSettings/platform-web__state-position.dark.png` |
| platform=web，state=position | light | `DeskKeyboardSettings/platform-web__state-position.light.png` |
| platform=web，state=conflict | dark | `DeskKeyboardSettings/platform-web__state-conflict.dark.png` |
| platform=web，state=conflict | light | `DeskKeyboardSettings/platform-web__state-conflict.light.png` |
| platform=web，state=protected | dark | `DeskKeyboardSettings/platform-web__state-protected.dark.png` |
| platform=web，state=protected | light | `DeskKeyboardSettings/platform-web__state-protected.light.png` |
| platform=web，state=unavailable | dark | `DeskKeyboardSettings/platform-web__state-unavailable.dark.png` |
| platform=web，state=unavailable | light | `DeskKeyboardSettings/platform-web__state-unavailable.light.png` |
| platform=web，state=disabled | dark | `DeskKeyboardSettings/platform-web__state-disabled.dark.png` |
| platform=web，state=disabled | light | `DeskKeyboardSettings/platform-web__state-disabled.light.png` |
| platform=web，state=terminal | dark | `DeskKeyboardSettings/platform-web__state-terminal.dark.png` |
| platform=web，state=terminal | light | `DeskKeyboardSettings/platform-web__state-terminal.light.png` |
| platform=web，state=layoutConflict | dark | `DeskKeyboardSettings/platform-web__state-layoutConflict.dark.png` |
| platform=web，state=layoutConflict | light | `DeskKeyboardSettings/platform-web__state-layoutConflict.light.png` |

## 共享组件

不引用共享组件。

## Token

`--accent`、`--fg`、`--fg-muted`、`--fg-on-accent`、`--fg-subtle`、`--fill-faint`、`--fill-regular`、`--fill-strong`、`--font-sans`、`--line-focus`、`--line-hair`、`--radius-capsule`、`--radius-card`、`--surface-card`

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- section aria-label=“快捷键一览”
  - label “搜索动作、按键或作用域”
  - input type=“search”
  - ul aria-label=“应用动作”
    - li
      - “收起侧栏”
      - p “{{scopeLabel}} · 当前工作台”
      - p “需要有侧栏”
      - 若 `{{hasExample}}`
        - kbd “{{exampleKey}}”
      - 若 `{{isDisabled}}` “已禁用 · 无键”
      - 若 `{{isTerminal}}` “交给终端 · 无应用键”
      - 若 `{{layoutConflict}}` “当前布局下有重叠绑定，已停用。”
      - button aria-label=“编辑收起侧栏的快捷键” aria-expanded=“{{expanded}}” type=“button” “编辑”
    - 若 `{{showEditor}}`
      - li
        - section aria-label=“编辑收起侧栏的快捷键”
          - 若 `{{isDesktop}}`
            - label “录制用途”
            - select
              - option “替换主绑定”
              - option “添加别名”
          - “录制模式”
          - label
            - input type=“radio”
            - “字符”
          - label
            - input type=“radio”
            - “物理位置”
          - label “作用域”
          - select
            - option “终端输入”
            - option “工作台”
          - p “录制一个组合。Tab 移出录制区，Escape 取消录制。”
          - button type=“button” “录制组合”
          - p role=“status” “{{captureStatus}}”
          - 若 `{{showConflict}}`
            - p “{{conflictDetail}}”
            - label
              - input type=“checkbox”
              - “解除冲突动作的绑定”
          - 若 `{{showProtected}}`
            - p “此键原本会交给终端程序。保存后，在此作用域内可执行的应用动作将优先。”
            - label
              - input type=“checkbox”
              - “我确认覆盖程序输入”
          - button type=“button” “移除绑定”
          - button type=“button” “禁用快捷键”
          - button type=“button” “交给终端”
          - button type=“button” “取消”
          - button type=“button” “{{saveLabel}}”
    - li
      - “返回输出区”
      - p “终端输入 · 当前终端”
      - p “{{exitProtection}}”
      - kbd “{{exitKey}}”
    - 若 `{{isDesktop}}`
      - li
        - “增大终端字号”
        - p “终端输入 · 当前窗格”
        - kbd “{{zoomKey}}”
        - “别名”
        - kbd “{{zoomAlias}}”

## 文案

### 模板

- “快捷键一览”
- “搜索动作、按键或作用域”
- “应用动作”
- “收起侧栏”
- “{{scopeLabel}} · 当前工作台”
- “需要有侧栏”
- “已禁用 · 无键”
- “交给终端 · 无应用键”
- “当前布局下有重叠绑定，已停用。”
- “编辑收起侧栏的快捷键”
- “编辑”
- “录制用途”
- “替换主绑定”
- “添加别名”
- “录制模式”
- “字符”
- “物理位置”
- “作用域”
- “终端输入”
- “工作台”
- “录制一个组合。Tab 移出录制区，Escape 取消录制。”
- “录制组合”
- “解除冲突动作的绑定”
- “此键原本会交给终端程序。保存后，在此作用域内可执行的应用动作将优先。”
- “我确认覆盖程序输入”
- “移除绑定”
- “禁用快捷键”
- “交给终端”
- “取消”
- “返回输出区”
- “终端输入 · 当前终端”
- “增大终端字号”
- “终端输入 · 当前窗格”
- “别名”

### 脚本（默认数据与按状态切换的文案）

- “等待在录制区按一个组合。”
- “已录制物理位置 Ctrl+Shift+KeyM。”
- “已录制字符 ⌘J，保存前请先解决冲突。”
- “已录制字符 Ctrl+C，需要确认覆盖程序输入。”
- “当前键由宿主保留。请选择其他组合。”
- “⌘B”
- “工作台”
- “终端输入”
- “交给终端会使「命令面板」无键。请确认解除冲突动作的绑定。”
- “此键与「下一个等你处理」在终端输入中重叠。替换后该动作无键。”
- “确认交给终端”
- “保存绑定”
- “Shift + Escape”
- “Ctrl + Shift + F9”
- “固定退出路径，始终可用。”
- “已校准。替换前先在终端工具栏试按新组合。”
- “Ctrl+Shift++”
- “Ctrl+Shift+=”
