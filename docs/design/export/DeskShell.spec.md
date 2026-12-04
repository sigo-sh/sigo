<!-- Generated, do not edit by hand: after changing the board or the manifest, run pnpm design:generate -->

# Component · DeskShell desktop shell (DeskShell)

- Source: [DeskShell.dc.html](../DeskShell.dc.html)
- Source hash: `sha256:6592631416dc7316`
- Page title: Component · Desktop shell
- Group: Shared components
- Preview size: 1440 × 900
- Theme: dark / light

## State table

Board attributes (`data-props` in the canvas attribute editor):

| Attribute | Type | Values | Default |
| --- | --- | --- | --- |
| `theme` | enum | dark / light | "dark" |
| `focus` | enum | claude / zsh / dev | "claude" |
| `claudeView` | enum | terminal / chat / changes | "terminal" |
| `requestMode` | enum | options / terminal | "options" |
| `platform` | enum | desktop / web | "desktop" |
| `sidebarCollapsed` | boolean | true / false | false |
| `bots` | enum | off / empty / populated / localOffline / quotaExhausted | "populated" |
| `botSelected` | data | — | — |
| `botAdd` | data | — | — |
| `plan` | data | — | — |
| `panes` | data | — | — |
| `viewer` | data | — | — |
| `offlineMachine` | data | — | — |
| `offlineFor` | data | — | — |
| `dimMain` | data | — | — |
| `workNotice` | data | — | — |
| `grid` | data | — | — |
| `diffStats` | data | — | — |
| `inbox` | data | — | — |
| `paneProps` | data | — | — |
| `toast` | data | — | — |

Manifest records (`docs/design/manifest.json`):

| State | Platform | Implementation | Deviations |
| --- | --- | --- | --- |
| focus=claude / zsh / dev, claudeView=terminal, requestMode=options / terminal, bots=off, platform=desktop, sidebarCollapsed=false / true | desktop | partial | 14 |
| claudeView=chat, platform=desktop | desktop | not-started | 0 |
| focus=claude / zsh / dev, claudeView=terminal, requestMode=options / terminal, bots=off, platform=web, sidebarCollapsed=false / true | web | partial | 14 |
| claudeView=chat, platform=web | web | not-started | 0 |
| claudeView=changes, platform=desktop | desktop | not-started | 0 |
| claudeView=changes, platform=web | web | not-started | 0 |
| bots=empty / populated / localOffline / quotaExhausted, platform=desktop | desktop | not-started | 0 |
| bots=empty / populated / localOffline / quotaExhausted, platform=web | web | not-started | 0 |

State screenshots (run `pnpm design:render DeskShell` into `docs/design/export/DeskShell/`, 2×, not committed):

| State | Theme | File |
| --- | --- | --- |
| focus=claude, claudeView=terminal, requestMode=options, platform=desktop, sidebarCollapsed=false, bots=off | dark | `DeskShell/focus-claude__claudeView-terminal__requestMode-options__platform-desktop__sidebarCollapsed-false__bots-off.dark.png` |
| focus=claude, claudeView=terminal, requestMode=options, platform=desktop, sidebarCollapsed=false, bots=off | light | `DeskShell/focus-claude__claudeView-terminal__requestMode-options__platform-desktop__sidebarCollapsed-false__bots-off.light.png` |
| focus=claude, claudeView=terminal, requestMode=options, platform=desktop, sidebarCollapsed=true, bots=off | dark | `DeskShell/focus-claude__claudeView-terminal__requestMode-options__platform-desktop__sidebarCollapsed-true__bots-off.dark.png` |
| focus=claude, claudeView=terminal, requestMode=options, platform=desktop, sidebarCollapsed=true, bots=off | light | `DeskShell/focus-claude__claudeView-terminal__requestMode-options__platform-desktop__sidebarCollapsed-true__bots-off.light.png` |
| focus=claude, claudeView=terminal, requestMode=terminal, platform=desktop, sidebarCollapsed=false, bots=off | dark | `DeskShell/focus-claude__claudeView-terminal__requestMode-terminal__platform-desktop__sidebarCollapsed-false__bots-off.dark.png` |
| focus=claude, claudeView=terminal, requestMode=terminal, platform=desktop, sidebarCollapsed=false, bots=off | light | `DeskShell/focus-claude__claudeView-terminal__requestMode-terminal__platform-desktop__sidebarCollapsed-false__bots-off.light.png` |
| focus=claude, claudeView=terminal, requestMode=terminal, platform=desktop, sidebarCollapsed=true, bots=off | dark | `DeskShell/focus-claude__claudeView-terminal__requestMode-terminal__platform-desktop__sidebarCollapsed-true__bots-off.dark.png` |
| focus=claude, claudeView=terminal, requestMode=terminal, platform=desktop, sidebarCollapsed=true, bots=off | light | `DeskShell/focus-claude__claudeView-terminal__requestMode-terminal__platform-desktop__sidebarCollapsed-true__bots-off.light.png` |
| focus=zsh, claudeView=terminal, requestMode=options, platform=desktop, sidebarCollapsed=false, bots=off | dark | `DeskShell/focus-zsh__claudeView-terminal__requestMode-options__platform-desktop__sidebarCollapsed-false__bots-off.dark.png` |
| focus=zsh, claudeView=terminal, requestMode=options, platform=desktop, sidebarCollapsed=false, bots=off | light | `DeskShell/focus-zsh__claudeView-terminal__requestMode-options__platform-desktop__sidebarCollapsed-false__bots-off.light.png` |
| focus=zsh, claudeView=terminal, requestMode=options, platform=desktop, sidebarCollapsed=true, bots=off | dark | `DeskShell/focus-zsh__claudeView-terminal__requestMode-options__platform-desktop__sidebarCollapsed-true__bots-off.dark.png` |
| focus=zsh, claudeView=terminal, requestMode=options, platform=desktop, sidebarCollapsed=true, bots=off | light | `DeskShell/focus-zsh__claudeView-terminal__requestMode-options__platform-desktop__sidebarCollapsed-true__bots-off.light.png` |
| focus=zsh, claudeView=terminal, requestMode=terminal, platform=desktop, sidebarCollapsed=false, bots=off | dark | `DeskShell/focus-zsh__claudeView-terminal__requestMode-terminal__platform-desktop__sidebarCollapsed-false__bots-off.dark.png` |
| focus=zsh, claudeView=terminal, requestMode=terminal, platform=desktop, sidebarCollapsed=false, bots=off | light | `DeskShell/focus-zsh__claudeView-terminal__requestMode-terminal__platform-desktop__sidebarCollapsed-false__bots-off.light.png` |
| focus=zsh, claudeView=terminal, requestMode=terminal, platform=desktop, sidebarCollapsed=true, bots=off | dark | `DeskShell/focus-zsh__claudeView-terminal__requestMode-terminal__platform-desktop__sidebarCollapsed-true__bots-off.dark.png` |
| focus=zsh, claudeView=terminal, requestMode=terminal, platform=desktop, sidebarCollapsed=true, bots=off | light | `DeskShell/focus-zsh__claudeView-terminal__requestMode-terminal__platform-desktop__sidebarCollapsed-true__bots-off.light.png` |
| focus=dev, claudeView=terminal, requestMode=options, platform=desktop, sidebarCollapsed=false, bots=off | dark | `DeskShell/focus-dev__claudeView-terminal__requestMode-options__platform-desktop__sidebarCollapsed-false__bots-off.dark.png` |
| focus=dev, claudeView=terminal, requestMode=options, platform=desktop, sidebarCollapsed=false, bots=off | light | `DeskShell/focus-dev__claudeView-terminal__requestMode-options__platform-desktop__sidebarCollapsed-false__bots-off.light.png` |
| focus=dev, claudeView=terminal, requestMode=options, platform=desktop, sidebarCollapsed=true, bots=off | dark | `DeskShell/focus-dev__claudeView-terminal__requestMode-options__platform-desktop__sidebarCollapsed-true__bots-off.dark.png` |
| focus=dev, claudeView=terminal, requestMode=options, platform=desktop, sidebarCollapsed=true, bots=off | light | `DeskShell/focus-dev__claudeView-terminal__requestMode-options__platform-desktop__sidebarCollapsed-true__bots-off.light.png` |
| focus=dev, claudeView=terminal, requestMode=terminal, platform=desktop, sidebarCollapsed=false, bots=off | dark | `DeskShell/focus-dev__claudeView-terminal__requestMode-terminal__platform-desktop__sidebarCollapsed-false__bots-off.dark.png` |
| focus=dev, claudeView=terminal, requestMode=terminal, platform=desktop, sidebarCollapsed=false, bots=off | light | `DeskShell/focus-dev__claudeView-terminal__requestMode-terminal__platform-desktop__sidebarCollapsed-false__bots-off.light.png` |
| focus=dev, claudeView=terminal, requestMode=terminal, platform=desktop, sidebarCollapsed=true, bots=off | dark | `DeskShell/focus-dev__claudeView-terminal__requestMode-terminal__platform-desktop__sidebarCollapsed-true__bots-off.dark.png` |
| focus=dev, claudeView=terminal, requestMode=terminal, platform=desktop, sidebarCollapsed=true, bots=off | light | `DeskShell/focus-dev__claudeView-terminal__requestMode-terminal__platform-desktop__sidebarCollapsed-true__bots-off.light.png` |
| claudeView=chat, platform=desktop | dark | `DeskShell/claudeView-chat__platform-desktop.dark.png` |
| claudeView=chat, platform=desktop | light | `DeskShell/claudeView-chat__platform-desktop.light.png` |
| focus=claude, claudeView=terminal, requestMode=options, platform=web, sidebarCollapsed=false, bots=off | dark | `DeskShell/focus-claude__claudeView-terminal__requestMode-options__platform-web__sidebarCollapsed-false__bots-off.dark.png` |
| focus=claude, claudeView=terminal, requestMode=options, platform=web, sidebarCollapsed=false, bots=off | light | `DeskShell/focus-claude__claudeView-terminal__requestMode-options__platform-web__sidebarCollapsed-false__bots-off.light.png` |
| focus=claude, claudeView=terminal, requestMode=options, platform=web, sidebarCollapsed=true, bots=off | dark | `DeskShell/focus-claude__claudeView-terminal__requestMode-options__platform-web__sidebarCollapsed-true__bots-off.dark.png` |
| focus=claude, claudeView=terminal, requestMode=options, platform=web, sidebarCollapsed=true, bots=off | light | `DeskShell/focus-claude__claudeView-terminal__requestMode-options__platform-web__sidebarCollapsed-true__bots-off.light.png` |
| focus=claude, claudeView=terminal, requestMode=terminal, platform=web, sidebarCollapsed=false, bots=off | dark | `DeskShell/focus-claude__claudeView-terminal__requestMode-terminal__platform-web__sidebarCollapsed-false__bots-off.dark.png` |
| focus=claude, claudeView=terminal, requestMode=terminal, platform=web, sidebarCollapsed=false, bots=off | light | `DeskShell/focus-claude__claudeView-terminal__requestMode-terminal__platform-web__sidebarCollapsed-false__bots-off.light.png` |
| focus=claude, claudeView=terminal, requestMode=terminal, platform=web, sidebarCollapsed=true, bots=off | dark | `DeskShell/focus-claude__claudeView-terminal__requestMode-terminal__platform-web__sidebarCollapsed-true__bots-off.dark.png` |
| focus=claude, claudeView=terminal, requestMode=terminal, platform=web, sidebarCollapsed=true, bots=off | light | `DeskShell/focus-claude__claudeView-terminal__requestMode-terminal__platform-web__sidebarCollapsed-true__bots-off.light.png` |
| focus=zsh, claudeView=terminal, requestMode=options, platform=web, sidebarCollapsed=false, bots=off | dark | `DeskShell/focus-zsh__claudeView-terminal__requestMode-options__platform-web__sidebarCollapsed-false__bots-off.dark.png` |
| focus=zsh, claudeView=terminal, requestMode=options, platform=web, sidebarCollapsed=false, bots=off | light | `DeskShell/focus-zsh__claudeView-terminal__requestMode-options__platform-web__sidebarCollapsed-false__bots-off.light.png` |
| focus=zsh, claudeView=terminal, requestMode=options, platform=web, sidebarCollapsed=true, bots=off | dark | `DeskShell/focus-zsh__claudeView-terminal__requestMode-options__platform-web__sidebarCollapsed-true__bots-off.dark.png` |
| focus=zsh, claudeView=terminal, requestMode=options, platform=web, sidebarCollapsed=true, bots=off | light | `DeskShell/focus-zsh__claudeView-terminal__requestMode-options__platform-web__sidebarCollapsed-true__bots-off.light.png` |
| focus=zsh, claudeView=terminal, requestMode=terminal, platform=web, sidebarCollapsed=false, bots=off | dark | `DeskShell/focus-zsh__claudeView-terminal__requestMode-terminal__platform-web__sidebarCollapsed-false__bots-off.dark.png` |
| focus=zsh, claudeView=terminal, requestMode=terminal, platform=web, sidebarCollapsed=false, bots=off | light | `DeskShell/focus-zsh__claudeView-terminal__requestMode-terminal__platform-web__sidebarCollapsed-false__bots-off.light.png` |
| focus=zsh, claudeView=terminal, requestMode=terminal, platform=web, sidebarCollapsed=true, bots=off | dark | `DeskShell/focus-zsh__claudeView-terminal__requestMode-terminal__platform-web__sidebarCollapsed-true__bots-off.dark.png` |
| focus=zsh, claudeView=terminal, requestMode=terminal, platform=web, sidebarCollapsed=true, bots=off | light | `DeskShell/focus-zsh__claudeView-terminal__requestMode-terminal__platform-web__sidebarCollapsed-true__bots-off.light.png` |
| focus=dev, claudeView=terminal, requestMode=options, platform=web, sidebarCollapsed=false, bots=off | dark | `DeskShell/focus-dev__claudeView-terminal__requestMode-options__platform-web__sidebarCollapsed-false__bots-off.dark.png` |
| focus=dev, claudeView=terminal, requestMode=options, platform=web, sidebarCollapsed=false, bots=off | light | `DeskShell/focus-dev__claudeView-terminal__requestMode-options__platform-web__sidebarCollapsed-false__bots-off.light.png` |
| focus=dev, claudeView=terminal, requestMode=options, platform=web, sidebarCollapsed=true, bots=off | dark | `DeskShell/focus-dev__claudeView-terminal__requestMode-options__platform-web__sidebarCollapsed-true__bots-off.dark.png` |
| focus=dev, claudeView=terminal, requestMode=options, platform=web, sidebarCollapsed=true, bots=off | light | `DeskShell/focus-dev__claudeView-terminal__requestMode-options__platform-web__sidebarCollapsed-true__bots-off.light.png` |
| focus=dev, claudeView=terminal, requestMode=terminal, platform=web, sidebarCollapsed=false, bots=off | dark | `DeskShell/focus-dev__claudeView-terminal__requestMode-terminal__platform-web__sidebarCollapsed-false__bots-off.dark.png` |
| focus=dev, claudeView=terminal, requestMode=terminal, platform=web, sidebarCollapsed=false, bots=off | light | `DeskShell/focus-dev__claudeView-terminal__requestMode-terminal__platform-web__sidebarCollapsed-false__bots-off.light.png` |
| focus=dev, claudeView=terminal, requestMode=terminal, platform=web, sidebarCollapsed=true, bots=off | dark | `DeskShell/focus-dev__claudeView-terminal__requestMode-terminal__platform-web__sidebarCollapsed-true__bots-off.dark.png` |
| focus=dev, claudeView=terminal, requestMode=terminal, platform=web, sidebarCollapsed=true, bots=off | light | `DeskShell/focus-dev__claudeView-terminal__requestMode-terminal__platform-web__sidebarCollapsed-true__bots-off.light.png` |
| claudeView=chat, platform=web | dark | `DeskShell/claudeView-chat__platform-web.dark.png` |
| claudeView=chat, platform=web | light | `DeskShell/claudeView-chat__platform-web.light.png` |
| claudeView=changes, platform=desktop | dark | `DeskShell/claudeView-changes__platform-desktop.dark.png` |
| claudeView=changes, platform=desktop | light | `DeskShell/claudeView-changes__platform-desktop.light.png` |
| claudeView=changes, platform=web | dark | `DeskShell/claudeView-changes__platform-web.dark.png` |
| claudeView=changes, platform=web | light | `DeskShell/claudeView-changes__platform-web.light.png` |
| platform=desktop, bots=empty | dark | `DeskShell/platform-desktop__bots-empty.dark.png` |
| platform=desktop, bots=empty | light | `DeskShell/platform-desktop__bots-empty.light.png` |
| platform=desktop, bots=populated | dark | `DeskShell/platform-desktop__bots-populated.dark.png` |
| platform=desktop, bots=populated | light | `DeskShell/platform-desktop__bots-populated.light.png` |
| platform=desktop, bots=localOffline | dark | `DeskShell/platform-desktop__bots-localOffline.dark.png` |
| platform=desktop, bots=localOffline | light | `DeskShell/platform-desktop__bots-localOffline.light.png` |
| platform=desktop, bots=quotaExhausted | dark | `DeskShell/platform-desktop__bots-quotaExhausted.dark.png` |
| platform=desktop, bots=quotaExhausted | light | `DeskShell/platform-desktop__bots-quotaExhausted.light.png` |
| platform=web, bots=empty | dark | `DeskShell/platform-web__bots-empty.dark.png` |
| platform=web, bots=empty | light | `DeskShell/platform-web__bots-empty.light.png` |
| platform=web, bots=populated | dark | `DeskShell/platform-web__bots-populated.dark.png` |
| platform=web, bots=populated | light | `DeskShell/platform-web__bots-populated.light.png` |
| platform=web, bots=localOffline | dark | `DeskShell/platform-web__bots-localOffline.dark.png` |
| platform=web, bots=localOffline | light | `DeskShell/platform-web__bots-localOffline.light.png` |
| platform=web, bots=quotaExhausted | dark | `DeskShell/platform-web__bots-quotaExhausted.dark.png` |
| platform=web, bots=quotaExhausted | light | `DeskShell/platform-web__bots-quotaExhausted.light.png` |

## Shared components

- **PaneCard** (theme={{theme}}, title={{p.title}}, meta={{p.meta}}, status={{p.status}}, focused={{p.focused}}, view={{p.view}}, chat-available={{p.chatAvailable}}, request-mode={{requestMode}}, lines={{p.lines}}, footer={{p.footer}}, note={{p.note}}, pty-size={{p.ptySize}}, notice={{p.notice}}, fit-cols={{p.fitCols}}, exit={{p.exit}}, offline={{p.offline}}, summary={{p.summary}}, diff-stat={{p.diffStat}}, changes={{p.changes}}, changes-state={{p.changesState}}, menu={{p.menu}}, drop={{p.drop}}, transfer={{p.transfer}}, marks={{p.marks}}, interrupted={{p.interrupted}}, on-focus={{p.onFocus}}, on-view={{p.onView}})

## Token

`--accent`, `--accent-dim`, `--danger`, `--elevation-lift`, `--elevation-overlay`, `--elevation-rest`, `--elevation-sidebar`, `--fg`, `--fg-bot-1`, `--fg-bot-2`, `--fg-bot-3`, `--fg-bot-4`, `--fg-bot-5`, `--fg-disabled`, `--fg-muted`, `--fg-on-accent`, `--fg-on-popover`, `--fg-on-tile-`, `--fg-on-tile-1`, `--fg-subtle`, `--fill-regular`, `--fill-selected`, `--fill-strong`, `--font-mono`, `--font-sans`, `--line`, `--line-hair`, `--line-overlay`, `--radius-capsule`, `--radius-card`, `--radius-inner`, `--radius-panel`, `--radius-row`, `--radius-tile`, `--status-active`, `--status-attention`, `--status-done`, `--status-idle`, `--surface-canvas`, `--surface-float`, `--surface-ground`, `--surface-popover`, `--surface-vibrancy`, `--tile-`, `--tile-1`

## Structure

Only semantic elements, control flow (if / each) and component references are kept; pure layout div and span are omitted, and icons only record svg.

- if `{{sidebarOpen}}`
  - aside
    - if `{{isDesktop}}`
    - button aria-label=“Collapse sidebar” type=“button”
      - svg
    - button aria-label=“New terminal” type=“button” title=“New terminal ⌘T”
      - svg
    - button aria-label=“Jump to terminal or Space” type=“button”
      - svg
      - “Search”
      - “⌘K”
    - nav aria-label=“{{navLabel}}”
      - if `{{hasBots}}`
        - section aria-label=“Bots”
          - button aria-expanded=“{{botsSec.expanded}}” type=“button” “Bots”
          - button aria-label=“New Bot” type=“button” title=“New Bot”
            - svg
          - if `{{botsSec.open}}`
            - if `{{botsEmpty}}`
              - a → DeskBotNew
                - svg
                - “New Bot”
            - each `{{bots}}` as `b`
              - a aria-label=“{{b.label}}” aria-current=“{{b.current}}” title=“{{b.last}}” → DeskBotChat
                - svg
                - “{{b.name}}”
                - if `{{b.isPaused}}`
                  - svg role=“img” aria-label=“Paused”
                - if `{{b.isOffline}}`
                  - span role=“img” aria-label=“Machine offline”
                - if `{{b.hasCount}}`
                  - span aria-label=“{{b.countLabel}}” “{{b.count}}”
                - if `{{b.showTime}}` “{{b.time}}”
            - if `{{hasPausedBots}}`
              - button aria-expanded=“{{pausedBotsExpanded}}” type=“button”
                - svg
                - “{{pausedBotsLabel}}”
      - section aria-label=“Spaces”
        - button aria-expanded=“{{spacesSec.expanded}}” type=“button” “Spaces”
        - button aria-label=“Filter by machine” type=“button”
          - “All machines”
          - svg
        - if `{{spacesSec.open}}`
          - each `{{machines}}` as `m`
            - section aria-label=“{{m.name}}”
              - “{{m.name}}”
              - if `{{m.offline}}` “{{m.offlineFor}}”
              - button aria-label=“New Space on this machine” type=“button”
                - svg
              - each `{{m.spaces}}` as `s`
                - a aria-current=“{{s.current}}”
                  - “{{s.letter}}”
                  - “{{s.name}}”
                  - “{{s.branch}}”
                  - if `{{s.hasSync}}` “{{s.sync}}”
                - each `{{s.worktrees}}` as `w`
                  - a title=“{{w.branch}}”
                    - svg
                    - “{{w.label}}”
      - section aria-label=“Inbox”
        - button aria-expanded=“{{inboxSec.expanded}}” type=“button”
          - “Inbox”
          - if `{{inboxBadgeShown}}`
            - span aria-label=“{{inboxBadgeLabel}}” “{{inboxBadge}}”
        - kbd title=“Next waiting for you” “⌘J”
        - if `{{inboxSec.open}}`
          - each `{{groups}}` as `g`
            - section
              - button aria-expanded=“{{g.expanded}}” type=“button”
                - “{{g.label}}”
                - “{{g.count}}”
              - each `{{g.items}}` as `a`
                - a title=“{{a.tip}}”
                  - if `{{a.isNeeds}}`
                    - svg
                  - if `{{a.isWork}}`
                    - svg
                  - if `{{a.isDone}}`
                    - svg
                  - if `{{a.isIdle}}`
                    - svg
                  - “{{a.title}}”
                  - if `{{a.isBot}}`
                    - svg
                    - “{{a.space}}”
                  - if `{{a.notBot}}` “{{a.space}}”
                  - if `{{a.pinned}}`
                    - svg role=“img” aria-label=“Pinned”
                  - “{{a.time}}”
                  - if `{{a.unread}}` “Unread”
                - if `{{a.hasMenu}}`
                  - div role=“menu” aria-label=“{{a.title}} actions”
                    - each `{{rowMenu}}` as `rm`
                      - button role=“menuitem” type=“button”
                        - “{{rm.label}}”
                        - “{{rm.note}}”
                - each `{{a.helpers}}` as `h`
                  - a
                    - “{{h.title}}”
                    - “{{h.time}}”
    - if `{{hasAccount}}`
      - a aria-label=“Account, plan and usage” → DeskSettingsNav
        - “Z”
        - “zio-314”
        - if `{{hasPlanTag}}` “{{planTag}}”
      - a aria-label=“Add phone” title=“Add phone” → DeskAddPhone
        - svg
      - button aria-label=“Settings” type=“button” title=“Settings ⌘,”
        - svg
    - if `{{noAccount}}`
      - a → DeskAddPhone
        - svg
        - “Add phone”
      - button aria-label=“Account and devices” type=“button” title=“Account and devices”
        - svg
      - button aria-label=“Settings” type=“button” title=“Settings ⌘,”
        - svg
- main
  - header
    - if `{{sidebarCollapsed}}`
      - if `{{isDesktop}}`
      - button aria-label=“Expand sidebar” type=“button”
        - svg
      - “H”
      - “sigo”
    - div role=“tablist” aria-label=“sigo tabs”
      - each `{{tabs}}` as `t`
        - button role=“tab” aria-selected=“{{t.selected}}” type=“button” “{{t.name}}”
    - button aria-label=“New tab” type=“button” title=“New tab ⌘T”
      - svg
  - each `{{panes}}` as `p`
    - component **PaneCard**
  - if `{{hasWorkNotice}}`
    - div role=“alert”
      - svg
      - “{{workNotice.title}}”
      - “{{workNotice.detail}}”
      - “{{workNotice.countdown}}”
      - “{{workNotice.note}}”
      - button type=“button” “{{workNotice.primary}}”
      - button type=“button” “{{workNotice.secondary}}”
      - each `{{workNoticeHint}}` as `h` “{{h.t}}”
      - a “{{workNotice.link}}”
  - if `{{hasToast}}`
    - div role=“status”
      - “{{toast.text}}”
      - if `{{hasToastDetail}}` “{{toast.detail}}”
      - if `{{hasToastAction}}`
        - button type=“button”
          - “{{toast.action}}”
          - kbd “{{toast.kbd}}”
      - button aria-label=“Dismiss notice” type=“button”
        - svg
  - footer
    - “{{onlineText}}”
    - if `{{hasViewer}}`
      - svg
      - “{{viewer}}”
    - “sigo-13 · feat/sigo-13-component-library”
    - “⌘J Next waiting for you”
    - “⌘K Commands”

## Copy

### Template

- “Collapse sidebar”
- “New terminal”
- “New terminal ⌘T”
- “Jump to terminal or Space”
- “Search”
- “⌘K”
- “Bots”
- “New Bot”
- “Paused”
- “Machine offline”
- “Spaces”
- “Filter by machine”
- “All machines”
- “New Space on this machine”
- “Behind remote”
- “Inbox”
- “Next waiting for you”
- “⌘J”
- “Pinned”
- “Unread”
- “{{a.title}} actions”
- “Account, plan and usage”
- “Z”
- “zio-314”
- “Add phone”
- “Settings”
- “Settings ⌘,”
- “Account and devices”
- “Expand sidebar”
- “H”
- “sigo”
- “sigo tabs”
- “New tab”
- “New tab ⌘T”
- “Dismiss notice”
- “sigo-13 · feat/sigo-13-component-library”
- “⌘J Next waiting for you”
- “⌘K Commands”

### Script (default data and state-switched copy)

- “M”
- “items waiting for you”
- “Iris”
- “#43 guardrail awaiting approval”
- “Sentry on-call”
- “Checking Sentry #88213”
- “PR acceptance”
- “MacBook offline · 2 queued”
- “Dependency check”
- “Paused”
- “MacBook offline · 1 queued”
- “Paused · cloud hours used up”
- “PR #10806 verified, all good”
- “Collapse paused”
- “Waiting for you”
- “SIGO-13 wrap-up”
- “Record Android read-only / take control / input as unverified items and move to done?”
- “Computer slowdown check”
- “Reading powermetrics needs sudo. Continue?”
- “#43 add index to orders table”
- “Guardrail: production write operation, awaiting your approval”
- “Done”
- “Audit terminal shortcuts”
- “In progress”
- “Review MR 769”
- “Run e2e regression”
- “Compare API docs”
- “pnpm dev:web”
- “Metrics API”
- “#45 Investigate Sentry #88213”
- “Idle”
- “Check GitHub Runner”
- “Pinned”
- “Unpin”
- “Pin”
- “Mark as unread”
- “Not yet viewed”
- “Remind in 1 hour”
- “Mute”
- “Turn off push only”
- “MacBook Pro”
- “Offline 12 min”
- “H”
- “E”
- “B”
- “S”
- “machines online”
- “Desktop white-screen check”
- “SIGO-22 merged into the integration branch”
- “Standards and Spec reviews running in parallel.”
- “pnpm check”
- “lint ✓ types ✓ boundaries ✓”
- “tests 412 passed · 0 failed”
- “Read docs/agents/acceptance.md”
- “Sub-ticket status”
- “SIGO-19 mobile forms done”
- “SIGO-20 mobile overlays done”
- “SIGO-21 mobile display done”
- “SIGO-22 completeness done”
- “About to tick SIGO-13 acceptance in Multica.”
- “Android verified only up to the pairing page; read-only / take control / input not tested on a real device.”
- “Record them as ‘unverified items’ and move to done?”
- “❯ 1 Record as unverified, move to done”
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
- “Waiting for your reply · 4 min”
- “iPhone just typed”
- “minmax(0, 1.4fr) minmax(0, 1fr)”
- “minmax(0, 1fr) minmax(0, 1fr)”
- “iPhone is observing”
- “Bots, Spaces and Inbox”
- “Inbox and Spaces”
- “Trial”
- “Pro”
- “waiting for you”
