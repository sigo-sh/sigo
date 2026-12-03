<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# 组件 · DeskShell 桌面外壳（DeskShell）

- 源码：[DeskShell.dc.html](../DeskShell.dc.html)
- 源码哈希：`sha256:0dccf5974ed2d767`
- 页面标题：组件 · 桌面外壳
- 分组：共享组件
- 预览尺寸：1440 × 900
- 主题：dark / light

## 状态表

画板属性（画布属性编辑器里的 `data-props`）：

| 属性 | 类型 | 取值 | 默认 |
| --- | --- | --- | --- |
| `theme` | 枚举 | dark / light | "dark" |
| `focus` | 枚举 | claude / zsh / dev | "claude" |
| `claudeView` | 枚举 | terminal / chat / changes | "terminal" |
| `requestMode` | 枚举 | options / terminal | "options" |
| `platform` | 枚举 | desktop / web | "desktop" |
| `sidebarCollapsed` | 开关 | true / false | false |
| `bots` | 枚举 | off / empty / populated / localOffline / quotaExhausted | "populated" |
| `botSelected` | 数据 | — | — |
| `botAdd` | 数据 | — | — |
| `plan` | 数据 | — | — |
| `panes` | 数据 | — | — |
| `viewer` | 数据 | — | — |
| `offlineMachine` | 数据 | — | — |
| `offlineFor` | 数据 | — | — |
| `dimMain` | 数据 | — | — |
| `workNotice` | 数据 | — | — |
| `grid` | 数据 | — | — |
| `diffStats` | 数据 | — | — |
| `inbox` | 数据 | — | — |
| `paneProps` | 数据 | — | — |
| `toast` | 数据 | — | — |

manifest 记录（`docs/design/manifest.json`）：

| 状态 | 平台 | 实现 | 偏差 |
| --- | --- | --- | --- |
| focus=claude / zsh / dev，claudeView=terminal，requestMode=options / terminal，bots=off，platform=desktop，sidebarCollapsed=false / true | desktop | partial | 14 |
| claudeView=chat，platform=desktop | desktop | not-started | 0 |
| focus=claude / zsh / dev，claudeView=terminal，requestMode=options / terminal，bots=off，platform=web，sidebarCollapsed=false / true | web | partial | 14 |
| claudeView=chat，platform=web | web | not-started | 0 |
| claudeView=changes，platform=desktop | desktop | not-started | 0 |
| claudeView=changes，platform=web | web | not-started | 0 |
| bots=empty / populated / localOffline / quotaExhausted，platform=desktop | desktop | not-started | 0 |
| bots=empty / populated / localOffline / quotaExhausted，platform=web | web | not-started | 0 |

状态截图（运行 `pnpm design:render DeskShell` 生成到 `docs/design/export/DeskShell/`，2×，不提交）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| focus=claude，claudeView=terminal，requestMode=options，platform=desktop，sidebarCollapsed=false，bots=off | dark | `DeskShell/focus-claude__claudeView-terminal__requestMode-options__platform-desktop__sidebarCollapsed-false__bots-off.dark.png` |
| focus=claude，claudeView=terminal，requestMode=options，platform=desktop，sidebarCollapsed=false，bots=off | light | `DeskShell/focus-claude__claudeView-terminal__requestMode-options__platform-desktop__sidebarCollapsed-false__bots-off.light.png` |
| focus=claude，claudeView=terminal，requestMode=options，platform=desktop，sidebarCollapsed=true，bots=off | dark | `DeskShell/focus-claude__claudeView-terminal__requestMode-options__platform-desktop__sidebarCollapsed-true__bots-off.dark.png` |
| focus=claude，claudeView=terminal，requestMode=options，platform=desktop，sidebarCollapsed=true，bots=off | light | `DeskShell/focus-claude__claudeView-terminal__requestMode-options__platform-desktop__sidebarCollapsed-true__bots-off.light.png` |
| focus=claude，claudeView=terminal，requestMode=terminal，platform=desktop，sidebarCollapsed=false，bots=off | dark | `DeskShell/focus-claude__claudeView-terminal__requestMode-terminal__platform-desktop__sidebarCollapsed-false__bots-off.dark.png` |
| focus=claude，claudeView=terminal，requestMode=terminal，platform=desktop，sidebarCollapsed=false，bots=off | light | `DeskShell/focus-claude__claudeView-terminal__requestMode-terminal__platform-desktop__sidebarCollapsed-false__bots-off.light.png` |
| focus=claude，claudeView=terminal，requestMode=terminal，platform=desktop，sidebarCollapsed=true，bots=off | dark | `DeskShell/focus-claude__claudeView-terminal__requestMode-terminal__platform-desktop__sidebarCollapsed-true__bots-off.dark.png` |
| focus=claude，claudeView=terminal，requestMode=terminal，platform=desktop，sidebarCollapsed=true，bots=off | light | `DeskShell/focus-claude__claudeView-terminal__requestMode-terminal__platform-desktop__sidebarCollapsed-true__bots-off.light.png` |
| focus=zsh，claudeView=terminal，requestMode=options，platform=desktop，sidebarCollapsed=false，bots=off | dark | `DeskShell/focus-zsh__claudeView-terminal__requestMode-options__platform-desktop__sidebarCollapsed-false__bots-off.dark.png` |
| focus=zsh，claudeView=terminal，requestMode=options，platform=desktop，sidebarCollapsed=false，bots=off | light | `DeskShell/focus-zsh__claudeView-terminal__requestMode-options__platform-desktop__sidebarCollapsed-false__bots-off.light.png` |
| focus=zsh，claudeView=terminal，requestMode=options，platform=desktop，sidebarCollapsed=true，bots=off | dark | `DeskShell/focus-zsh__claudeView-terminal__requestMode-options__platform-desktop__sidebarCollapsed-true__bots-off.dark.png` |
| focus=zsh，claudeView=terminal，requestMode=options，platform=desktop，sidebarCollapsed=true，bots=off | light | `DeskShell/focus-zsh__claudeView-terminal__requestMode-options__platform-desktop__sidebarCollapsed-true__bots-off.light.png` |
| focus=zsh，claudeView=terminal，requestMode=terminal，platform=desktop，sidebarCollapsed=false，bots=off | dark | `DeskShell/focus-zsh__claudeView-terminal__requestMode-terminal__platform-desktop__sidebarCollapsed-false__bots-off.dark.png` |
| focus=zsh，claudeView=terminal，requestMode=terminal，platform=desktop，sidebarCollapsed=false，bots=off | light | `DeskShell/focus-zsh__claudeView-terminal__requestMode-terminal__platform-desktop__sidebarCollapsed-false__bots-off.light.png` |
| focus=zsh，claudeView=terminal，requestMode=terminal，platform=desktop，sidebarCollapsed=true，bots=off | dark | `DeskShell/focus-zsh__claudeView-terminal__requestMode-terminal__platform-desktop__sidebarCollapsed-true__bots-off.dark.png` |
| focus=zsh，claudeView=terminal，requestMode=terminal，platform=desktop，sidebarCollapsed=true，bots=off | light | `DeskShell/focus-zsh__claudeView-terminal__requestMode-terminal__platform-desktop__sidebarCollapsed-true__bots-off.light.png` |
| focus=dev，claudeView=terminal，requestMode=options，platform=desktop，sidebarCollapsed=false，bots=off | dark | `DeskShell/focus-dev__claudeView-terminal__requestMode-options__platform-desktop__sidebarCollapsed-false__bots-off.dark.png` |
| focus=dev，claudeView=terminal，requestMode=options，platform=desktop，sidebarCollapsed=false，bots=off | light | `DeskShell/focus-dev__claudeView-terminal__requestMode-options__platform-desktop__sidebarCollapsed-false__bots-off.light.png` |
| focus=dev，claudeView=terminal，requestMode=options，platform=desktop，sidebarCollapsed=true，bots=off | dark | `DeskShell/focus-dev__claudeView-terminal__requestMode-options__platform-desktop__sidebarCollapsed-true__bots-off.dark.png` |
| focus=dev，claudeView=terminal，requestMode=options，platform=desktop，sidebarCollapsed=true，bots=off | light | `DeskShell/focus-dev__claudeView-terminal__requestMode-options__platform-desktop__sidebarCollapsed-true__bots-off.light.png` |
| focus=dev，claudeView=terminal，requestMode=terminal，platform=desktop，sidebarCollapsed=false，bots=off | dark | `DeskShell/focus-dev__claudeView-terminal__requestMode-terminal__platform-desktop__sidebarCollapsed-false__bots-off.dark.png` |
| focus=dev，claudeView=terminal，requestMode=terminal，platform=desktop，sidebarCollapsed=false，bots=off | light | `DeskShell/focus-dev__claudeView-terminal__requestMode-terminal__platform-desktop__sidebarCollapsed-false__bots-off.light.png` |
| focus=dev，claudeView=terminal，requestMode=terminal，platform=desktop，sidebarCollapsed=true，bots=off | dark | `DeskShell/focus-dev__claudeView-terminal__requestMode-terminal__platform-desktop__sidebarCollapsed-true__bots-off.dark.png` |
| focus=dev，claudeView=terminal，requestMode=terminal，platform=desktop，sidebarCollapsed=true，bots=off | light | `DeskShell/focus-dev__claudeView-terminal__requestMode-terminal__platform-desktop__sidebarCollapsed-true__bots-off.light.png` |
| claudeView=chat，platform=desktop | dark | `DeskShell/claudeView-chat__platform-desktop.dark.png` |
| claudeView=chat，platform=desktop | light | `DeskShell/claudeView-chat__platform-desktop.light.png` |
| focus=claude，claudeView=terminal，requestMode=options，platform=web，sidebarCollapsed=false，bots=off | dark | `DeskShell/focus-claude__claudeView-terminal__requestMode-options__platform-web__sidebarCollapsed-false__bots-off.dark.png` |
| focus=claude，claudeView=terminal，requestMode=options，platform=web，sidebarCollapsed=false，bots=off | light | `DeskShell/focus-claude__claudeView-terminal__requestMode-options__platform-web__sidebarCollapsed-false__bots-off.light.png` |
| focus=claude，claudeView=terminal，requestMode=options，platform=web，sidebarCollapsed=true，bots=off | dark | `DeskShell/focus-claude__claudeView-terminal__requestMode-options__platform-web__sidebarCollapsed-true__bots-off.dark.png` |
| focus=claude，claudeView=terminal，requestMode=options，platform=web，sidebarCollapsed=true，bots=off | light | `DeskShell/focus-claude__claudeView-terminal__requestMode-options__platform-web__sidebarCollapsed-true__bots-off.light.png` |
| focus=claude，claudeView=terminal，requestMode=terminal，platform=web，sidebarCollapsed=false，bots=off | dark | `DeskShell/focus-claude__claudeView-terminal__requestMode-terminal__platform-web__sidebarCollapsed-false__bots-off.dark.png` |
| focus=claude，claudeView=terminal，requestMode=terminal，platform=web，sidebarCollapsed=false，bots=off | light | `DeskShell/focus-claude__claudeView-terminal__requestMode-terminal__platform-web__sidebarCollapsed-false__bots-off.light.png` |
| focus=claude，claudeView=terminal，requestMode=terminal，platform=web，sidebarCollapsed=true，bots=off | dark | `DeskShell/focus-claude__claudeView-terminal__requestMode-terminal__platform-web__sidebarCollapsed-true__bots-off.dark.png` |
| focus=claude，claudeView=terminal，requestMode=terminal，platform=web，sidebarCollapsed=true，bots=off | light | `DeskShell/focus-claude__claudeView-terminal__requestMode-terminal__platform-web__sidebarCollapsed-true__bots-off.light.png` |
| focus=zsh，claudeView=terminal，requestMode=options，platform=web，sidebarCollapsed=false，bots=off | dark | `DeskShell/focus-zsh__claudeView-terminal__requestMode-options__platform-web__sidebarCollapsed-false__bots-off.dark.png` |
| focus=zsh，claudeView=terminal，requestMode=options，platform=web，sidebarCollapsed=false，bots=off | light | `DeskShell/focus-zsh__claudeView-terminal__requestMode-options__platform-web__sidebarCollapsed-false__bots-off.light.png` |
| focus=zsh，claudeView=terminal，requestMode=options，platform=web，sidebarCollapsed=true，bots=off | dark | `DeskShell/focus-zsh__claudeView-terminal__requestMode-options__platform-web__sidebarCollapsed-true__bots-off.dark.png` |
| focus=zsh，claudeView=terminal，requestMode=options，platform=web，sidebarCollapsed=true，bots=off | light | `DeskShell/focus-zsh__claudeView-terminal__requestMode-options__platform-web__sidebarCollapsed-true__bots-off.light.png` |
| focus=zsh，claudeView=terminal，requestMode=terminal，platform=web，sidebarCollapsed=false，bots=off | dark | `DeskShell/focus-zsh__claudeView-terminal__requestMode-terminal__platform-web__sidebarCollapsed-false__bots-off.dark.png` |
| focus=zsh，claudeView=terminal，requestMode=terminal，platform=web，sidebarCollapsed=false，bots=off | light | `DeskShell/focus-zsh__claudeView-terminal__requestMode-terminal__platform-web__sidebarCollapsed-false__bots-off.light.png` |
| focus=zsh，claudeView=terminal，requestMode=terminal，platform=web，sidebarCollapsed=true，bots=off | dark | `DeskShell/focus-zsh__claudeView-terminal__requestMode-terminal__platform-web__sidebarCollapsed-true__bots-off.dark.png` |
| focus=zsh，claudeView=terminal，requestMode=terminal，platform=web，sidebarCollapsed=true，bots=off | light | `DeskShell/focus-zsh__claudeView-terminal__requestMode-terminal__platform-web__sidebarCollapsed-true__bots-off.light.png` |
| focus=dev，claudeView=terminal，requestMode=options，platform=web，sidebarCollapsed=false，bots=off | dark | `DeskShell/focus-dev__claudeView-terminal__requestMode-options__platform-web__sidebarCollapsed-false__bots-off.dark.png` |
| focus=dev，claudeView=terminal，requestMode=options，platform=web，sidebarCollapsed=false，bots=off | light | `DeskShell/focus-dev__claudeView-terminal__requestMode-options__platform-web__sidebarCollapsed-false__bots-off.light.png` |
| focus=dev，claudeView=terminal，requestMode=options，platform=web，sidebarCollapsed=true，bots=off | dark | `DeskShell/focus-dev__claudeView-terminal__requestMode-options__platform-web__sidebarCollapsed-true__bots-off.dark.png` |
| focus=dev，claudeView=terminal，requestMode=options，platform=web，sidebarCollapsed=true，bots=off | light | `DeskShell/focus-dev__claudeView-terminal__requestMode-options__platform-web__sidebarCollapsed-true__bots-off.light.png` |
| focus=dev，claudeView=terminal，requestMode=terminal，platform=web，sidebarCollapsed=false，bots=off | dark | `DeskShell/focus-dev__claudeView-terminal__requestMode-terminal__platform-web__sidebarCollapsed-false__bots-off.dark.png` |
| focus=dev，claudeView=terminal，requestMode=terminal，platform=web，sidebarCollapsed=false，bots=off | light | `DeskShell/focus-dev__claudeView-terminal__requestMode-terminal__platform-web__sidebarCollapsed-false__bots-off.light.png` |
| focus=dev，claudeView=terminal，requestMode=terminal，platform=web，sidebarCollapsed=true，bots=off | dark | `DeskShell/focus-dev__claudeView-terminal__requestMode-terminal__platform-web__sidebarCollapsed-true__bots-off.dark.png` |
| focus=dev，claudeView=terminal，requestMode=terminal，platform=web，sidebarCollapsed=true，bots=off | light | `DeskShell/focus-dev__claudeView-terminal__requestMode-terminal__platform-web__sidebarCollapsed-true__bots-off.light.png` |
| claudeView=chat，platform=web | dark | `DeskShell/claudeView-chat__platform-web.dark.png` |
| claudeView=chat，platform=web | light | `DeskShell/claudeView-chat__platform-web.light.png` |
| claudeView=changes，platform=desktop | dark | `DeskShell/claudeView-changes__platform-desktop.dark.png` |
| claudeView=changes，platform=desktop | light | `DeskShell/claudeView-changes__platform-desktop.light.png` |
| claudeView=changes，platform=web | dark | `DeskShell/claudeView-changes__platform-web.dark.png` |
| claudeView=changes，platform=web | light | `DeskShell/claudeView-changes__platform-web.light.png` |
| platform=desktop，bots=empty | dark | `DeskShell/platform-desktop__bots-empty.dark.png` |
| platform=desktop，bots=empty | light | `DeskShell/platform-desktop__bots-empty.light.png` |
| platform=desktop，bots=populated | dark | `DeskShell/platform-desktop__bots-populated.dark.png` |
| platform=desktop，bots=populated | light | `DeskShell/platform-desktop__bots-populated.light.png` |
| platform=desktop，bots=localOffline | dark | `DeskShell/platform-desktop__bots-localOffline.dark.png` |
| platform=desktop，bots=localOffline | light | `DeskShell/platform-desktop__bots-localOffline.light.png` |
| platform=desktop，bots=quotaExhausted | dark | `DeskShell/platform-desktop__bots-quotaExhausted.dark.png` |
| platform=desktop，bots=quotaExhausted | light | `DeskShell/platform-desktop__bots-quotaExhausted.light.png` |
| platform=web，bots=empty | dark | `DeskShell/platform-web__bots-empty.dark.png` |
| platform=web，bots=empty | light | `DeskShell/platform-web__bots-empty.light.png` |
| platform=web，bots=populated | dark | `DeskShell/platform-web__bots-populated.dark.png` |
| platform=web，bots=populated | light | `DeskShell/platform-web__bots-populated.light.png` |
| platform=web，bots=localOffline | dark | `DeskShell/platform-web__bots-localOffline.dark.png` |
| platform=web，bots=localOffline | light | `DeskShell/platform-web__bots-localOffline.light.png` |
| platform=web，bots=quotaExhausted | dark | `DeskShell/platform-web__bots-quotaExhausted.dark.png` |
| platform=web，bots=quotaExhausted | light | `DeskShell/platform-web__bots-quotaExhausted.light.png` |

## 共享组件

- **PaneCard**（theme={{theme}}，title={{p.title}}，meta={{p.meta}}，status={{p.status}}，focused={{p.focused}}，view={{p.view}}，chat-available={{p.chatAvailable}}，request-mode={{requestMode}}，lines={{p.lines}}，footer={{p.footer}}，note={{p.note}}，pty-size={{p.ptySize}}，notice={{p.notice}}，fit-cols={{p.fitCols}}，exit={{p.exit}}，offline={{p.offline}}，summary={{p.summary}}，diff-stat={{p.diffStat}}，changes={{p.changes}}，changes-state={{p.changesState}}，menu={{p.menu}}，drop={{p.drop}}，transfer={{p.transfer}}，marks={{p.marks}}，interrupted={{p.interrupted}}，on-focus={{p.onFocus}}，on-view={{p.onView}}）

## Token

`--accent`、`--accent-dim`、`--danger`、`--elevation-lift`、`--elevation-overlay`、`--elevation-rest`、`--elevation-sidebar`、`--fg`、`--fg-bot-1`、`--fg-bot-2`、`--fg-bot-3`、`--fg-bot-4`、`--fg-bot-5`、`--fg-disabled`、`--fg-muted`、`--fg-on-accent`、`--fg-on-popover`、`--fg-on-tile-`、`--fg-on-tile-1`、`--fg-subtle`、`--fill-regular`、`--fill-selected`、`--fill-strong`、`--font-mono`、`--font-sans`、`--line`、`--line-hair`、`--line-overlay`、`--radius-capsule`、`--radius-card`、`--radius-inner`、`--radius-panel`、`--radius-row`、`--radius-tile`、`--status-active`、`--status-attention`、`--status-done`、`--status-idle`、`--surface-canvas`、`--surface-float`、`--surface-ground`、`--surface-popover`、`--surface-vibrancy`、`--tile-`、`--tile-1`

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- 若 `{{sidebarOpen}}`
  - aside
    - 若 `{{isDesktop}}`
    - button aria-label=“收起侧栏” type=“button”
      - svg
    - button aria-label=“新建终端” type=“button” title=“新建终端 ⌘T”
      - svg
    - button aria-label=“跳转到终端或 Space” type=“button”
      - svg
      - “搜索”
      - “⌘K”
    - nav aria-label=“{{navLabel}}”
      - 若 `{{hasBots}}`
        - section aria-label=“Bots”
          - button aria-expanded=“{{botsSec.expanded}}” type=“button” “Bots”
          - button aria-label=“新建 Bot” type=“button” title=“新建 Bot”
            - svg
          - 若 `{{botsSec.open}}`
            - 若 `{{botsEmpty}}`
              - a → DeskBotNew
                - svg
                - “新建 Bot”
            - 逐项 `{{bots}}` 为 `b`
              - a aria-label=“{{b.label}}” aria-current=“{{b.current}}” title=“{{b.last}}” → DeskBotChat
                - svg
                - “{{b.name}}”
                - 若 `{{b.isPaused}}`
                  - svg role=“img” aria-label=“已暂停”
                - 若 `{{b.isOffline}}`
                  - span role=“img” aria-label=“电脑离线”
                - 若 `{{b.hasCount}}`
                  - span aria-label=“{{b.countLabel}}” “{{b.count}}”
                - 若 `{{b.showTime}}` “{{b.time}}”
            - 若 `{{hasPausedBots}}`
              - button aria-expanded=“{{pausedBotsExpanded}}” type=“button”
                - svg
                - “{{pausedBotsLabel}}”
      - section aria-label=“Spaces”
        - button aria-expanded=“{{spacesSec.expanded}}” type=“button” “Spaces”
        - button aria-label=“按电脑筛选” type=“button”
          - “全部电脑”
          - svg
        - 若 `{{spacesSec.open}}`
          - 逐项 `{{machines}}` 为 `m`
            - section aria-label=“{{m.name}}”
              - “{{m.name}}”
              - 若 `{{m.offline}}` “{{m.offlineFor}}”
              - button aria-label=“在这台机器新建 Space” type=“button”
                - svg
              - 逐项 `{{m.spaces}}` 为 `s`
                - a aria-current=“{{s.current}}”
                  - “{{s.letter}}”
                  - “{{s.name}}”
                  - “{{s.branch}}”
                  - 若 `{{s.hasSync}}` “{{s.sync}}”
                - 逐项 `{{s.worktrees}}` 为 `w`
                  - a title=“{{w.branch}}”
                    - svg
                    - “{{w.label}}”
      - section aria-label=“Inbox”
        - button aria-expanded=“{{inboxSec.expanded}}” type=“button”
          - “Inbox”
          - 若 `{{inboxBadgeShown}}`
            - span aria-label=“{{inboxBadgeLabel}}” “{{inboxBadge}}”
        - kbd title=“下一个等你处理” “⌘J”
        - 若 `{{inboxSec.open}}`
          - 逐项 `{{groups}}` 为 `g`
            - section
              - button aria-expanded=“{{g.expanded}}” type=“button”
                - “{{g.label}}”
                - “{{g.count}}”
              - 逐项 `{{g.items}}` 为 `a`
                - a title=“{{a.tip}}”
                  - 若 `{{a.isNeeds}}`
                    - svg
                  - 若 `{{a.isWork}}`
                    - svg
                  - 若 `{{a.isDone}}`
                    - svg
                  - 若 `{{a.isIdle}}`
                    - svg
                  - “{{a.title}}”
                  - 若 `{{a.isBot}}`
                    - svg
                    - “{{a.space}}”
                  - 若 `{{a.notBot}}` “{{a.space}}”
                  - 若 `{{a.pinned}}`
                    - svg role=“img” aria-label=“已置顶”
                  - “{{a.time}}”
                  - 若 `{{a.unread}}` “未读”
                - 若 `{{a.hasMenu}}`
                  - div role=“menu” aria-label=“{{a.title}} 的操作”
                    - 逐项 `{{rowMenu}}` 为 `rm`
                      - button role=“menuitem” type=“button”
                        - “{{rm.label}}”
                        - “{{rm.note}}”
                - 逐项 `{{a.helpers}}` 为 `h`
                  - a
                    - “{{h.title}}”
                    - “{{h.time}}”
    - 若 `{{hasAccount}}`
      - a aria-label=“账号、套餐与用量” → DeskSettingsNav
        - “Z”
        - “zio-314”
        - 若 `{{hasPlanTag}}` “{{planTag}}”
      - a aria-label=“添加手机” title=“添加手机” → DeskAddPhone
        - svg
      - button aria-label=“设置” type=“button” title=“设置 ⌘,”
        - svg
    - 若 `{{noAccount}}`
      - a → DeskAddPhone
        - svg
        - “添加手机”
      - button aria-label=“账号与设备” type=“button” title=“账号与设备”
        - svg
      - button aria-label=“设置” type=“button” title=“设置 ⌘,”
        - svg
- main
  - header
    - 若 `{{sidebarCollapsed}}`
      - 若 `{{isDesktop}}`
      - button aria-label=“展开侧栏” type=“button”
        - svg
      - “H”
      - “sigo”
    - div role=“tablist” aria-label=“sigo 标签”
      - 逐项 `{{tabs}}` 为 `t`
        - button role=“tab” aria-selected=“{{t.selected}}” type=“button” “{{t.name}}”
    - button aria-label=“新建标签” type=“button” title=“新建标签 ⌘T”
      - svg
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
  - 若 `{{hasToast}}`
    - div role=“status”
      - “{{toast.text}}”
      - 若 `{{hasToastDetail}}` “{{toast.detail}}”
      - 若 `{{hasToastAction}}`
        - button type=“button”
          - “{{toast.action}}”
          - kbd “{{toast.kbd}}”
      - button aria-label=“关闭提示” type=“button”
        - svg
  - footer
    - “{{onlineText}}”
    - 若 `{{hasViewer}}`
      - svg
      - “{{viewer}}”
    - “sigo-13 · feat/sigo-13-component-library”
    - “⌘J 下一个等你处理”
    - “⌘K 命令”

## 文案

### 模板

- “收起侧栏”
- “新建终端”
- “新建终端 ⌘T”
- “跳转到终端或 Space”
- “搜索”
- “⌘K”
- “Bots”
- “新建 Bot”
- “已暂停”
- “电脑离线”
- “Spaces”
- “按电脑筛选”
- “全部电脑”
- “在这台机器新建 Space”
- “落后远端”
- “Inbox”
- “下一个等你处理”
- “⌘J”
- “已置顶”
- “未读”
- “{{a.title}} 的操作”
- “账号、套餐与用量”
- “Z”
- “zio-314”
- “添加手机”
- “设置”
- “设置 ⌘,”
- “账号与设备”
- “展开侧栏”
- “H”
- “sigo”
- “sigo 标签”
- “新建标签”
- “新建标签 ⌘T”
- “关闭提示”
- “sigo-13 · feat/sigo-13-component-library”
- “⌘J 下一个等你处理”
- “⌘K 命令”

### 脚本（默认数据与按状态切换的文案）

- “M”
- “件事等你处理”
- “Iris”
- “#43 护栏等你批准”
- “刚刚”
- “Sentry 值班”
- “在查 Sentry #88213”
- “PR 验收”
- “MacBook 离线 · 排队 2”
- “依赖巡检”
- “已暂停”
- “昨天”
- “MacBook 离线 · 排队 1”
- “已暂停 · 云时长用完”
- “验完 PR #10806，没问题”
- “收起已暂停”
- “等你处理”
- “SIGO-13 收尾”
- “把 Android 只读 / 接管 / 输入记为未验证项并推进 done？”
- “电脑卡顿排查”
- “读取 powermetrics 需要 sudo，要继续吗？”
- “#43 给 orders 表补索引”
- “护栏：生产环境写操作，等你批准”
- “已完成”
- “盘点终端快捷键”
- “进行中”
- “审查 MR 769”
- “跑 e2e 回归”
- “比对接口文档”
- “pnpm dev:web”
- “指标接口”
- “#45 排查 Sentry #88213”
- “空闲”
- “检查 GitHub Runner”
- “置顶”
- “取消置顶”
- “标为未读”
- “还没看过”
- “1 小时后提醒”
- “静音”
- “只关推送”
- “MacBook Pro”
- “离线 12 分钟”
- “H”
- “E”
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
- “minmax(0, 1.4fr) minmax(0, 1fr)”
- “minmax(0, 1fr) minmax(0, 1fr)”
- “iPhone 正在查看”
- “Bots、Spaces 与 Inbox”
- “Inbox 与 Spaces”
- “体验中”
- “Pro”
- “件等你处理”
