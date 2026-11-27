<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# 组件 · DeskShell 桌面外壳（DeskShell）

- 源码：[DeskShell.dc.html](../DeskShell.dc.html)
- 源码哈希：`sha256:c387e3b577afb353`
- 分组：共享组件
- 预览尺寸：1440 × 900
- 主题：dark / light

## 状态表

画板属性（画布属性编辑器里的 `data-props`）：

| 属性 | 类型 | 取值 | 默认 |
| --- | --- | --- | --- |
| `theme` | 枚举 | dark / light | "dark" |
| `focus` | 枚举 | claude / zsh / dev | "claude" |
| `claudeView` | 枚举 | terminal / chat | "terminal" |
| `requestMode` | 枚举 | keys / options | "keys" |
| `platform` | 枚举 | desktop / web | "desktop" |
| `panes` | 数据 | — | — |
| `viewer` | 数据 | — | — |
| `offlineMachine` | 数据 | — | — |
| `offlineFor` | 数据 | — | — |
| `dimMain` | 数据 | — | — |
| `workNotice` | 数据 | — | — |

manifest 记录（`docs/design/manifest.json`）：

| 状态 | 平台 | 实现 | 偏差 |
| --- | --- | --- | --- |
| focus=claude / zsh / dev，claudeView=terminal，requestMode=keys / options，platform=desktop | desktop | partial | 0 |
| claudeView=chat，platform=desktop | desktop | not-started | 0 |
| focus=claude / zsh / dev，claudeView=terminal，requestMode=keys / options，platform=web | web | partial | 0 |
| claudeView=chat，platform=web | web | not-started | 0 |

状态截图（`docs/design/export/DeskShell/`，登记在 `shots.json`，按 docs/design/export/README.md 截图）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| focus=claude，claudeView=terminal，requestMode=keys，platform=desktop | dark | [focus-claude__claudeView-terminal__requestMode-keys__platform-desktop.dark.png](./DeskShell/focus-claude__claudeView-terminal__requestMode-keys__platform-desktop.dark.png) |
| focus=claude，claudeView=terminal，requestMode=keys，platform=desktop | light | [focus-claude__claudeView-terminal__requestMode-keys__platform-desktop.light.png](./DeskShell/focus-claude__claudeView-terminal__requestMode-keys__platform-desktop.light.png) |
| focus=claude，claudeView=terminal，requestMode=options，platform=desktop | dark | [focus-claude__claudeView-terminal__requestMode-options__platform-desktop.dark.png](./DeskShell/focus-claude__claudeView-terminal__requestMode-options__platform-desktop.dark.png) |
| focus=claude，claudeView=terminal，requestMode=options，platform=desktop | light | [focus-claude__claudeView-terminal__requestMode-options__platform-desktop.light.png](./DeskShell/focus-claude__claudeView-terminal__requestMode-options__platform-desktop.light.png) |
| focus=zsh，claudeView=terminal，requestMode=keys，platform=desktop | dark | [focus-zsh__claudeView-terminal__requestMode-keys__platform-desktop.dark.png](./DeskShell/focus-zsh__claudeView-terminal__requestMode-keys__platform-desktop.dark.png) |
| focus=zsh，claudeView=terminal，requestMode=keys，platform=desktop | light | [focus-zsh__claudeView-terminal__requestMode-keys__platform-desktop.light.png](./DeskShell/focus-zsh__claudeView-terminal__requestMode-keys__platform-desktop.light.png) |
| focus=zsh，claudeView=terminal，requestMode=options，platform=desktop | dark | [focus-zsh__claudeView-terminal__requestMode-options__platform-desktop.dark.png](./DeskShell/focus-zsh__claudeView-terminal__requestMode-options__platform-desktop.dark.png) |
| focus=zsh，claudeView=terminal，requestMode=options，platform=desktop | light | [focus-zsh__claudeView-terminal__requestMode-options__platform-desktop.light.png](./DeskShell/focus-zsh__claudeView-terminal__requestMode-options__platform-desktop.light.png) |
| focus=dev，claudeView=terminal，requestMode=keys，platform=desktop | dark | [focus-dev__claudeView-terminal__requestMode-keys__platform-desktop.dark.png](./DeskShell/focus-dev__claudeView-terminal__requestMode-keys__platform-desktop.dark.png) |
| focus=dev，claudeView=terminal，requestMode=keys，platform=desktop | light | [focus-dev__claudeView-terminal__requestMode-keys__platform-desktop.light.png](./DeskShell/focus-dev__claudeView-terminal__requestMode-keys__platform-desktop.light.png) |
| focus=dev，claudeView=terminal，requestMode=options，platform=desktop | dark | [focus-dev__claudeView-terminal__requestMode-options__platform-desktop.dark.png](./DeskShell/focus-dev__claudeView-terminal__requestMode-options__platform-desktop.dark.png) |
| focus=dev，claudeView=terminal，requestMode=options，platform=desktop | light | [focus-dev__claudeView-terminal__requestMode-options__platform-desktop.light.png](./DeskShell/focus-dev__claudeView-terminal__requestMode-options__platform-desktop.light.png) |
| claudeView=chat，platform=desktop | dark | [claudeView-chat__platform-desktop.dark.png](./DeskShell/claudeView-chat__platform-desktop.dark.png) |
| claudeView=chat，platform=desktop | light | [claudeView-chat__platform-desktop.light.png](./DeskShell/claudeView-chat__platform-desktop.light.png) |
| focus=claude，claudeView=terminal，requestMode=keys，platform=web | dark | [focus-claude__claudeView-terminal__requestMode-keys__platform-web.dark.png](./DeskShell/focus-claude__claudeView-terminal__requestMode-keys__platform-web.dark.png) |
| focus=claude，claudeView=terminal，requestMode=keys，platform=web | light | [focus-claude__claudeView-terminal__requestMode-keys__platform-web.light.png](./DeskShell/focus-claude__claudeView-terminal__requestMode-keys__platform-web.light.png) |
| focus=claude，claudeView=terminal，requestMode=options，platform=web | dark | [focus-claude__claudeView-terminal__requestMode-options__platform-web.dark.png](./DeskShell/focus-claude__claudeView-terminal__requestMode-options__platform-web.dark.png) |
| focus=claude，claudeView=terminal，requestMode=options，platform=web | light | [focus-claude__claudeView-terminal__requestMode-options__platform-web.light.png](./DeskShell/focus-claude__claudeView-terminal__requestMode-options__platform-web.light.png) |
| focus=zsh，claudeView=terminal，requestMode=keys，platform=web | dark | [focus-zsh__claudeView-terminal__requestMode-keys__platform-web.dark.png](./DeskShell/focus-zsh__claudeView-terminal__requestMode-keys__platform-web.dark.png) |
| focus=zsh，claudeView=terminal，requestMode=keys，platform=web | light | [focus-zsh__claudeView-terminal__requestMode-keys__platform-web.light.png](./DeskShell/focus-zsh__claudeView-terminal__requestMode-keys__platform-web.light.png) |
| focus=zsh，claudeView=terminal，requestMode=options，platform=web | dark | [focus-zsh__claudeView-terminal__requestMode-options__platform-web.dark.png](./DeskShell/focus-zsh__claudeView-terminal__requestMode-options__platform-web.dark.png) |
| focus=zsh，claudeView=terminal，requestMode=options，platform=web | light | [focus-zsh__claudeView-terminal__requestMode-options__platform-web.light.png](./DeskShell/focus-zsh__claudeView-terminal__requestMode-options__platform-web.light.png) |
| focus=dev，claudeView=terminal，requestMode=keys，platform=web | dark | [focus-dev__claudeView-terminal__requestMode-keys__platform-web.dark.png](./DeskShell/focus-dev__claudeView-terminal__requestMode-keys__platform-web.dark.png) |
| focus=dev，claudeView=terminal，requestMode=keys，platform=web | light | [focus-dev__claudeView-terminal__requestMode-keys__platform-web.light.png](./DeskShell/focus-dev__claudeView-terminal__requestMode-keys__platform-web.light.png) |
| focus=dev，claudeView=terminal，requestMode=options，platform=web | dark | [focus-dev__claudeView-terminal__requestMode-options__platform-web.dark.png](./DeskShell/focus-dev__claudeView-terminal__requestMode-options__platform-web.dark.png) |
| focus=dev，claudeView=terminal，requestMode=options，platform=web | light | [focus-dev__claudeView-terminal__requestMode-options__platform-web.light.png](./DeskShell/focus-dev__claudeView-terminal__requestMode-options__platform-web.light.png) |
| claudeView=chat，platform=web | dark | [claudeView-chat__platform-web.dark.png](./DeskShell/claudeView-chat__platform-web.dark.png) |
| claudeView=chat，platform=web | light | [claudeView-chat__platform-web.light.png](./DeskShell/claudeView-chat__platform-web.light.png) |

## 共享组件

- **PaneCard**（theme={{theme}}，title={{p.title}}，meta={{p.meta}}，status={{p.status}}，focused={{p.focused}}，view={{p.view}}，chat-available={{p.chatAvailable}}，request-mode={{requestMode}}，lines={{p.lines}}，footer={{p.footer}}，note={{p.note}}，pty-size={{p.ptySize}}，notice={{p.notice}}，fit-cols={{p.fitCols}}，exit={{p.exit}}，offline={{p.offline}}，on-focus={{p.onFocus}}，on-view={{p.onView}}）

## Token

`--accent`、`--accent-foreground`、`--border`、`--card`、`--card-dim`、`--destructive`、`--elevation-lift`、`--foreground`、`--ground`、`--hair`、`--muted-foreground`、`--seg-bg`、`--selected`、`--status-active`、`--status-attention`、`--status-done`、`--text-3`、`--tile-`、`--tile-1`、`--tile-1-foreground`

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- aside
  - 若 `{{isDesktop}}`
  - button aria-label=“收起侧栏” type=“button”
    - svg
  - button type=“button”
    - svg
    - “跳转到终端或 Space”
    - kbd “⌘K”
  - nav aria-label=“Inbox 与 Spaces”
    - button aria-expanded=“{{inboxSec.expanded}}” type=“button”
      - svg
      - “Inbox”
      - “2”
    - 若 `{{inboxSec.open}}`
      - 逐项 `{{groups}}` 为 `g`
        - section
          - 若 `{{g.showHead}}`
            - “{{g.label}}”
            - “{{g.count}}”
            - 若 `{{g.hasHint}}`
              - kbd “{{g.hint}}”
          - 逐项 `{{g.items}}` 为 `a`
            - a
              - 若 `{{a.isNeeds}}`
                - svg
              - 若 `{{a.isWork}}`
                - svg
              - 若 `{{a.isDone}}`
                - svg
              - “{{a.title}}”
              - “{{a.space}}”
              - 若 `{{a.hasAsk}}` “{{a.ask}}”
              - “{{a.time}}”
              - 若 `{{a.unread}}` “未读”
            - 逐项 `{{a.helpers}}` 为 `h`
              - a
                - “{{h.title}}”
                - “{{h.time}}”
          - 若 `{{g.hasMore}}`
            - button type=“button” “{{g.more}}”
    - button aria-expanded=“{{spacesSec.expanded}}” type=“button”
      - svg
      - “Spaces”
    - button aria-label=“按电脑筛选” type=“button”
      - “全部电脑”
      - svg
    - 若 `{{spacesSec.open}}`
      - 逐项 `{{machines}}` 为 `m`
        - section
          - “{{m.name}}”
          - 若 `{{m.offline}}` “{{m.offlineFor}}”
          - button aria-label=“在这台机器新建 Space” type=“button”
            - svg
          - 逐项 `{{m.spaces}}` 为 `s`
            - a
              - “{{s.letter}}”
              - “{{s.name}}”
              - “{{s.branch}}”
              - 若 `{{s.hasSync}}` “{{s.sync}}”
            - 逐项 `{{s.worktrees}}` 为 `w`
              - a
                - svg
                - “{{w.name}}”
                - “{{w.branch}}”
  - a → DeskAddPhone
    - svg
    - “添加手机”
  - button aria-label=“账号与设备” type=“button” title=“账号与设备”
    - svg
  - button aria-label=“设置” type=“button” title=“设置 ⌘,”
    - svg
- main
  - header
    - “H”
    - “sigo”
    - “/”
    - div role=“tablist” aria-label=“sigo 标签”
      - 逐项 `{{tabs}}` 为 `t`
        - button role=“tab” aria-selected=“{{t.selected}}” type=“button” “{{t.name}}”
      - button aria-label=“新建标签” type=“button”
        - svg
    - 若 `{{hasViewer}}`
      - svg
      - “{{viewer}}”
  - 逐项 `{{panes}}` 为 `p`
    - 组件 **PaneCard**
  - 若 `{{hasWorkNotice}}`
    - div role=“alert”
      - svg
      - “{{workNotice.title}}”
      - “{{workNotice.detail}}”
      - “{{workNotice.countdown}}”
      - “{{workNotice.note}}”
      - button type=“button” “{{workNotice.primary}}”
      - button type=“button” “{{workNotice.secondary}}”
      - 逐项 `{{workNoticeHint}}` 为 `h` “{{h.t}}”
      - a “{{workNotice.link}}”
  - footer
    - “{{onlineText}}”
    - “sigo-13 · feat/sigo-13-component-library”
    - “⌘J 下一个等你处理”
    - “⌘K 命令”

## 文案

### 模板

- “收起侧栏”
- “跳转到终端或 Space”
- “⌘K”
- “Inbox 与 Spaces”
- “Inbox”
- “2”
- “未读”
- “Spaces”
- “按电脑筛选”
- “全部电脑”
- “在这台机器新建 Space”
- “落后远端”
- “添加手机”
- “账号与设备”
- “设置”
- “设置 ⌘,”
- “H”
- “sigo”
- “/”
- “sigo 标签”
- “新建标签”
- “sigo-13 · feat/sigo-13-component-library”
- “⌘J 下一个等你处理”
- “⌘K 命令”

### 脚本（默认数据与按状态切换的文案）

- “等你处理”
- “⌘J”
- “SIGO-13 收尾”
- “把 Android 只读 / 接管 / 输入记为未验证项并推进 done？”
- “电脑卡顿排查”
- “读取 powermetrics 需要 sudo，要继续吗？”
- “进行中”
- “审查 MR 769”
- “跑 e2e 回归”
- “比对接口文档”
- “pnpm dev:web”
- “指标接口”
- “已完成”
- “已完成 4 · 空闲 24”
- “MacBook Pro”
- “H”
- “E”
- “main · 2 个 worktree”
- “B”
- “S”
- “台机器在线”
- “台失联”
- “桌面白屏排查”
- “Review MR 769”
- “SIGO-22 已合入集成分支”
- “Standards 与 Spec 两路 review 并行中。”
- “pnpm check”
- “lint ✓ types ✓ boundaries ✓”
- “tests 412 passed · 0 failed”
- “读取 docs/agents/acceptance.md”
- “子票状态”
- “SIGO-19 mobile forms done”
- “SIGO-20 mobile overlays done”
- “SIGO-21 mobile display done”
- “SIGO-22 completeness done”
- “准备在 Multica 勾选 SIGO-13 验收。”
- “Android 只验到配对页，只读 / 接管 / 输入未在真机实测。”
- “把它们记为「未验证项」并推进 done 吗？”
- “❯ 1 记为未验证，推进 done”
- “2 先等我在 Android 上测完”
- “3 其他回复…”
- “git:(feat/sigo-13) gst”
- “On branch feat/sigo-13-component-library”
- “nothing to commit, working tree clean”
- “git:(feat/sigo-13) git log --oneline -3”
- “Merge SIGO-22 into integration”
- “feat(design-system): audit”
- “Merge SIGO-19 mobile forms”
- “git:(feat/sigo-13)”
- “VITE”
- “v7.1.3 ready in 412 ms”
- “➜ Local: http://127.0.0.1:5173/”
- “➜ Network: use --host to expose”
- “hmr update”
- “claude · sigo-13 · feat/sigo-13”
- “等你回复 · 4 分钟”
- “iPhone 刚输入过”
- “iPhone 正在查看”
