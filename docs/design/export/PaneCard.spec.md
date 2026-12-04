<!-- Generated, do not edit by hand: after changing the board or the manifest, run pnpm design:generate -->

# Component · PaneCard pane card (PaneCard)

- Source: [PaneCard.dc.html](../PaneCard.dc.html)
- Source hash: `sha256:4ab4628d3b45f594`
- Page title: Component · Pane card
- Group: Shared components
- Preview size: 720 × 240
- Theme: dark / light

## State table

Board attributes (`data-props` in the canvas attribute editor):

| Attribute | Type | Values | Default |
| --- | --- | --- | --- |
| `theme` | enum | dark / light | "dark" |
| `status` | enum | attention / active / idle / exited | "attention" |
| `focused` | boolean | true / false | true |
| `view` | enum | terminal / chat / summary / changes | "terminal" |
| `chatAvailable` | boolean | true / false | true |
| `requestMode` | enum | options / terminal | "options" |
| `title` | data | — | — |
| `meta` | data | — | — |
| `agent` | enum | claude / codex / agy / shell | "claude" |
| `lines` | data | — | — |
| `footer` | data | — | — |
| `note` | data | — | — |
| `ptySize` | data | — | — |
| `notice` | data | — | — |
| `fitCols` | data | — | — |
| `exit` | data | — | — |
| `offline` | data | — | — |
| `summary` | data | — | — |
| `footerMore` | data | — | — |
| `diffStat` | data | — | — |
| `changes` | data | — | — |
| `changesState` | data | — | — |
| `menu` | data | — | — |
| `drop` | data | — | — |
| `transfer` | data | — | — |
| `marks` | data | — | — |
| `interrupted` | data | — | — |
| `onFocus` | data | — | — |
| `onView` | data | — | — |

Manifest records (`docs/design/manifest.json`):

| State | Platform | Implementation | Deviations |
| --- | --- | --- | --- |
| status=attention / active / idle / exited, focused=true / false, view=terminal, chatAvailable=false, agent=claude / codex / agy / shell | desktop | partial | 4 |
| view=chat, chatAvailable=true, requestMode=options / terminal | desktop | implemented | 1 |
| status=attention / active / idle / exited, focused=true / false, view=terminal, chatAvailable=false, agent=claude / codex / agy / shell | web | partial | 4 |
| view=chat, chatAvailable=true, requestMode=options / terminal | web | implemented | 1 |
| status=attention / active / idle / exited, focused=true / false, view=summary | desktop | not-started | 0 |
| status=attention / active / idle / exited, focused=true / false, view=summary | web | not-started | 0 |
| view=changes | desktop | not-started | 0 |
| view=changes | web | not-started | 0 |

State screenshots (run `pnpm design:render PaneCard` into `docs/design/export/PaneCard/`, 2×, not committed):

| State | Theme | File |
| --- | --- | --- |
| status=attention, focused=true, view=terminal, chatAvailable=false, agent=claude | dark | `PaneCard/status-attention__focused-true__view-terminal__chatAvailable-false__agent-claude.dark.png` |
| status=attention, focused=true, view=terminal, chatAvailable=false, agent=claude | light | `PaneCard/status-attention__focused-true__view-terminal__chatAvailable-false__agent-claude.light.png` |
| status=attention, focused=true, view=terminal, chatAvailable=false, agent=codex | dark | `PaneCard/status-attention__focused-true__view-terminal__chatAvailable-false__agent-codex.dark.png` |
| status=attention, focused=true, view=terminal, chatAvailable=false, agent=codex | light | `PaneCard/status-attention__focused-true__view-terminal__chatAvailable-false__agent-codex.light.png` |
| status=attention, focused=true, view=terminal, chatAvailable=false, agent=agy | dark | `PaneCard/status-attention__focused-true__view-terminal__chatAvailable-false__agent-agy.dark.png` |
| status=attention, focused=true, view=terminal, chatAvailable=false, agent=agy | light | `PaneCard/status-attention__focused-true__view-terminal__chatAvailable-false__agent-agy.light.png` |
| status=attention, focused=true, view=terminal, chatAvailable=false, agent=shell | dark | `PaneCard/status-attention__focused-true__view-terminal__chatAvailable-false__agent-shell.dark.png` |
| status=attention, focused=true, view=terminal, chatAvailable=false, agent=shell | light | `PaneCard/status-attention__focused-true__view-terminal__chatAvailable-false__agent-shell.light.png` |
| status=attention, focused=false, view=terminal, chatAvailable=false, agent=claude | dark | `PaneCard/status-attention__focused-false__view-terminal__chatAvailable-false__agent-claude.dark.png` |
| status=attention, focused=false, view=terminal, chatAvailable=false, agent=claude | light | `PaneCard/status-attention__focused-false__view-terminal__chatAvailable-false__agent-claude.light.png` |
| status=attention, focused=false, view=terminal, chatAvailable=false, agent=codex | dark | `PaneCard/status-attention__focused-false__view-terminal__chatAvailable-false__agent-codex.dark.png` |
| status=attention, focused=false, view=terminal, chatAvailable=false, agent=codex | light | `PaneCard/status-attention__focused-false__view-terminal__chatAvailable-false__agent-codex.light.png` |
| status=attention, focused=false, view=terminal, chatAvailable=false, agent=agy | dark | `PaneCard/status-attention__focused-false__view-terminal__chatAvailable-false__agent-agy.dark.png` |
| status=attention, focused=false, view=terminal, chatAvailable=false, agent=agy | light | `PaneCard/status-attention__focused-false__view-terminal__chatAvailable-false__agent-agy.light.png` |
| status=attention, focused=false, view=terminal, chatAvailable=false, agent=shell | dark | `PaneCard/status-attention__focused-false__view-terminal__chatAvailable-false__agent-shell.dark.png` |
| status=attention, focused=false, view=terminal, chatAvailable=false, agent=shell | light | `PaneCard/status-attention__focused-false__view-terminal__chatAvailable-false__agent-shell.light.png` |
| status=active, focused=true, view=terminal, chatAvailable=false, agent=claude | dark | `PaneCard/status-active__focused-true__view-terminal__chatAvailable-false__agent-claude.dark.png` |
| status=active, focused=true, view=terminal, chatAvailable=false, agent=claude | light | `PaneCard/status-active__focused-true__view-terminal__chatAvailable-false__agent-claude.light.png` |
| status=active, focused=true, view=terminal, chatAvailable=false, agent=codex | dark | `PaneCard/status-active__focused-true__view-terminal__chatAvailable-false__agent-codex.dark.png` |
| status=active, focused=true, view=terminal, chatAvailable=false, agent=codex | light | `PaneCard/status-active__focused-true__view-terminal__chatAvailable-false__agent-codex.light.png` |
| status=active, focused=true, view=terminal, chatAvailable=false, agent=agy | dark | `PaneCard/status-active__focused-true__view-terminal__chatAvailable-false__agent-agy.dark.png` |
| status=active, focused=true, view=terminal, chatAvailable=false, agent=agy | light | `PaneCard/status-active__focused-true__view-terminal__chatAvailable-false__agent-agy.light.png` |
| status=active, focused=true, view=terminal, chatAvailable=false, agent=shell | dark | `PaneCard/status-active__focused-true__view-terminal__chatAvailable-false__agent-shell.dark.png` |
| status=active, focused=true, view=terminal, chatAvailable=false, agent=shell | light | `PaneCard/status-active__focused-true__view-terminal__chatAvailable-false__agent-shell.light.png` |
| status=active, focused=false, view=terminal, chatAvailable=false, agent=claude | dark | `PaneCard/status-active__focused-false__view-terminal__chatAvailable-false__agent-claude.dark.png` |
| status=active, focused=false, view=terminal, chatAvailable=false, agent=claude | light | `PaneCard/status-active__focused-false__view-terminal__chatAvailable-false__agent-claude.light.png` |
| status=active, focused=false, view=terminal, chatAvailable=false, agent=codex | dark | `PaneCard/status-active__focused-false__view-terminal__chatAvailable-false__agent-codex.dark.png` |
| status=active, focused=false, view=terminal, chatAvailable=false, agent=codex | light | `PaneCard/status-active__focused-false__view-terminal__chatAvailable-false__agent-codex.light.png` |
| status=active, focused=false, view=terminal, chatAvailable=false, agent=agy | dark | `PaneCard/status-active__focused-false__view-terminal__chatAvailable-false__agent-agy.dark.png` |
| status=active, focused=false, view=terminal, chatAvailable=false, agent=agy | light | `PaneCard/status-active__focused-false__view-terminal__chatAvailable-false__agent-agy.light.png` |
| status=active, focused=false, view=terminal, chatAvailable=false, agent=shell | dark | `PaneCard/status-active__focused-false__view-terminal__chatAvailable-false__agent-shell.dark.png` |
| status=active, focused=false, view=terminal, chatAvailable=false, agent=shell | light | `PaneCard/status-active__focused-false__view-terminal__chatAvailable-false__agent-shell.light.png` |
| status=idle, focused=true, view=terminal, chatAvailable=false, agent=claude | dark | `PaneCard/status-idle__focused-true__view-terminal__chatAvailable-false__agent-claude.dark.png` |
| status=idle, focused=true, view=terminal, chatAvailable=false, agent=claude | light | `PaneCard/status-idle__focused-true__view-terminal__chatAvailable-false__agent-claude.light.png` |
| status=idle, focused=true, view=terminal, chatAvailable=false, agent=codex | dark | `PaneCard/status-idle__focused-true__view-terminal__chatAvailable-false__agent-codex.dark.png` |
| status=idle, focused=true, view=terminal, chatAvailable=false, agent=codex | light | `PaneCard/status-idle__focused-true__view-terminal__chatAvailable-false__agent-codex.light.png` |
| status=idle, focused=true, view=terminal, chatAvailable=false, agent=agy | dark | `PaneCard/status-idle__focused-true__view-terminal__chatAvailable-false__agent-agy.dark.png` |
| status=idle, focused=true, view=terminal, chatAvailable=false, agent=agy | light | `PaneCard/status-idle__focused-true__view-terminal__chatAvailable-false__agent-agy.light.png` |
| status=idle, focused=true, view=terminal, chatAvailable=false, agent=shell | dark | `PaneCard/status-idle__focused-true__view-terminal__chatAvailable-false__agent-shell.dark.png` |
| status=idle, focused=true, view=terminal, chatAvailable=false, agent=shell | light | `PaneCard/status-idle__focused-true__view-terminal__chatAvailable-false__agent-shell.light.png` |
| status=idle, focused=false, view=terminal, chatAvailable=false, agent=claude | dark | `PaneCard/status-idle__focused-false__view-terminal__chatAvailable-false__agent-claude.dark.png` |
| status=idle, focused=false, view=terminal, chatAvailable=false, agent=claude | light | `PaneCard/status-idle__focused-false__view-terminal__chatAvailable-false__agent-claude.light.png` |
| status=idle, focused=false, view=terminal, chatAvailable=false, agent=codex | dark | `PaneCard/status-idle__focused-false__view-terminal__chatAvailable-false__agent-codex.dark.png` |
| status=idle, focused=false, view=terminal, chatAvailable=false, agent=codex | light | `PaneCard/status-idle__focused-false__view-terminal__chatAvailable-false__agent-codex.light.png` |
| status=idle, focused=false, view=terminal, chatAvailable=false, agent=agy | dark | `PaneCard/status-idle__focused-false__view-terminal__chatAvailable-false__agent-agy.dark.png` |
| status=idle, focused=false, view=terminal, chatAvailable=false, agent=agy | light | `PaneCard/status-idle__focused-false__view-terminal__chatAvailable-false__agent-agy.light.png` |
| status=idle, focused=false, view=terminal, chatAvailable=false, agent=shell | dark | `PaneCard/status-idle__focused-false__view-terminal__chatAvailable-false__agent-shell.dark.png` |
| status=idle, focused=false, view=terminal, chatAvailable=false, agent=shell | light | `PaneCard/status-idle__focused-false__view-terminal__chatAvailable-false__agent-shell.light.png` |
| status=exited, focused=true, view=terminal, chatAvailable=false, agent=claude | dark | `PaneCard/status-exited__focused-true__view-terminal__chatAvailable-false__agent-claude.dark.png` |
| status=exited, focused=true, view=terminal, chatAvailable=false, agent=claude | light | `PaneCard/status-exited__focused-true__view-terminal__chatAvailable-false__agent-claude.light.png` |
| status=exited, focused=true, view=terminal, chatAvailable=false, agent=codex | dark | `PaneCard/status-exited__focused-true__view-terminal__chatAvailable-false__agent-codex.dark.png` |
| status=exited, focused=true, view=terminal, chatAvailable=false, agent=codex | light | `PaneCard/status-exited__focused-true__view-terminal__chatAvailable-false__agent-codex.light.png` |
| status=exited, focused=true, view=terminal, chatAvailable=false, agent=agy | dark | `PaneCard/status-exited__focused-true__view-terminal__chatAvailable-false__agent-agy.dark.png` |
| status=exited, focused=true, view=terminal, chatAvailable=false, agent=agy | light | `PaneCard/status-exited__focused-true__view-terminal__chatAvailable-false__agent-agy.light.png` |
| status=exited, focused=true, view=terminal, chatAvailable=false, agent=shell | dark | `PaneCard/status-exited__focused-true__view-terminal__chatAvailable-false__agent-shell.dark.png` |
| status=exited, focused=true, view=terminal, chatAvailable=false, agent=shell | light | `PaneCard/status-exited__focused-true__view-terminal__chatAvailable-false__agent-shell.light.png` |
| status=exited, focused=false, view=terminal, chatAvailable=false, agent=claude | dark | `PaneCard/status-exited__focused-false__view-terminal__chatAvailable-false__agent-claude.dark.png` |
| status=exited, focused=false, view=terminal, chatAvailable=false, agent=claude | light | `PaneCard/status-exited__focused-false__view-terminal__chatAvailable-false__agent-claude.light.png` |
| status=exited, focused=false, view=terminal, chatAvailable=false, agent=codex | dark | `PaneCard/status-exited__focused-false__view-terminal__chatAvailable-false__agent-codex.dark.png` |
| status=exited, focused=false, view=terminal, chatAvailable=false, agent=codex | light | `PaneCard/status-exited__focused-false__view-terminal__chatAvailable-false__agent-codex.light.png` |
| status=exited, focused=false, view=terminal, chatAvailable=false, agent=agy | dark | `PaneCard/status-exited__focused-false__view-terminal__chatAvailable-false__agent-agy.dark.png` |
| status=exited, focused=false, view=terminal, chatAvailable=false, agent=agy | light | `PaneCard/status-exited__focused-false__view-terminal__chatAvailable-false__agent-agy.light.png` |
| status=exited, focused=false, view=terminal, chatAvailable=false, agent=shell | dark | `PaneCard/status-exited__focused-false__view-terminal__chatAvailable-false__agent-shell.dark.png` |
| status=exited, focused=false, view=terminal, chatAvailable=false, agent=shell | light | `PaneCard/status-exited__focused-false__view-terminal__chatAvailable-false__agent-shell.light.png` |
| view=chat, chatAvailable=true, requestMode=options | dark | `PaneCard/view-chat__chatAvailable-true__requestMode-options.dark.png` |
| view=chat, chatAvailable=true, requestMode=options | light | `PaneCard/view-chat__chatAvailable-true__requestMode-options.light.png` |
| view=chat, chatAvailable=true, requestMode=terminal | dark | `PaneCard/view-chat__chatAvailable-true__requestMode-terminal.dark.png` |
| view=chat, chatAvailable=true, requestMode=terminal | light | `PaneCard/view-chat__chatAvailable-true__requestMode-terminal.light.png` |
| status=attention, focused=true, view=summary | dark | `PaneCard/status-attention__focused-true__view-summary.dark.png` |
| status=attention, focused=true, view=summary | light | `PaneCard/status-attention__focused-true__view-summary.light.png` |
| status=attention, focused=false, view=summary | dark | `PaneCard/status-attention__focused-false__view-summary.dark.png` |
| status=attention, focused=false, view=summary | light | `PaneCard/status-attention__focused-false__view-summary.light.png` |
| status=active, focused=true, view=summary | dark | `PaneCard/status-active__focused-true__view-summary.dark.png` |
| status=active, focused=true, view=summary | light | `PaneCard/status-active__focused-true__view-summary.light.png` |
| status=active, focused=false, view=summary | dark | `PaneCard/status-active__focused-false__view-summary.dark.png` |
| status=active, focused=false, view=summary | light | `PaneCard/status-active__focused-false__view-summary.light.png` |
| status=idle, focused=true, view=summary | dark | `PaneCard/status-idle__focused-true__view-summary.dark.png` |
| status=idle, focused=true, view=summary | light | `PaneCard/status-idle__focused-true__view-summary.light.png` |
| status=idle, focused=false, view=summary | dark | `PaneCard/status-idle__focused-false__view-summary.dark.png` |
| status=idle, focused=false, view=summary | light | `PaneCard/status-idle__focused-false__view-summary.light.png` |
| status=exited, focused=true, view=summary | dark | `PaneCard/status-exited__focused-true__view-summary.dark.png` |
| status=exited, focused=true, view=summary | light | `PaneCard/status-exited__focused-true__view-summary.light.png` |
| status=exited, focused=false, view=summary | dark | `PaneCard/status-exited__focused-false__view-summary.dark.png` |
| status=exited, focused=false, view=summary | light | `PaneCard/status-exited__focused-false__view-summary.light.png` |
| view=changes | dark | `PaneCard/view-changes.dark.png` |
| view=changes | light | `PaneCard/view-changes.light.png` |

## Shared components

- **ChatThread** (bare={{ true }}, theme={{theme}}, request-mode={{requestMode}}, on-terminal={{toTerminal}})

## Token

`--accent`, `--accent-dim`, `--danger`, `--elevation-overlay`, `--elevation-rest`, `--fg`, `--fg-diff-added`, `--fg-diff-removed`, `--fg-muted`, `--fg-on-accent`, `--fg-on-popover`, `--fg-on-tooltip`, `--fg-subtle`, `--fg-terminal`, `--fg-terminal-dim`, `--fill-chip`, `--fill-diff-added`, `--fill-diff-removed`, `--fill-faint`, `--fill-hover`, `--fill-regular`, `--fill-segment`, `--fill-segment-on`, `--fill-selected`, `--fill-strong`, `--font-mono`, `--font-sans`, `--line-hair`, `--line-overlay`, `--line-overlay-divider`, `--radius-capsule`, `--radius-card`, `--radius-inner`, `--radius-panel`, `--radius-row`, `--status-active`, `--status-attention`, `--status-attention-ring`, `--status-done`, `--surface-card`, `--surface-card-dim`, `--surface-float`, `--surface-ground`, `--surface-popover`, `--surface-terminal`, `--surface-tooltip`

## Structure

Only semantic elements, control flow (if / each) and component references are kept; pure layout div and span are omitted, and icons only record svg.

- section aria-label=“{{ariaLabel}}”
  - span aria-label=“{{agentName}}” title=“{{agentName}}” “{{agentGlyph}}”
  - button aria-pressed=“{{pressed}}” type=“button”
    - “{{title}}”
    - “{{meta}}”
    - if `{{hasDiffStat}}`
      - “+{{diffAdded}}”
      - “−{{diffRemoved}}”
  - if `{{isAttention}}`
    - svg
  - if `{{isActive}}`
  - if `{{isIdle}}`
    - svg
  - if `{{isExited}}`
    - svg
  - if `{{hasViewSwitch}}`
    - div role=“tablist” aria-label=“View”
      - each `{{viewTabs}}` as `vt`
        - button role=“tab” aria-selected=“{{vt.selected}}” type=“button” “{{vt.label}}”
  - if `{{hasNote}}` “{{note}}”
  - button aria-label=“Pane menu” aria-expanded=“{{menuExpanded}}” type=“button”
    - svg
  - if `{{hasMenu}}`
    - div role=“menu” aria-label=“Pane menu”
      - each `{{menuItems}}` as `mi`
        - if `{{mi.divider}}`
          - div role=“separator”
        - if `{{mi.isItem}}`
          - button role=“menuitem” type=“button”
            - “{{mi.label}}”
            - kbd “{{mi.kbd}}”
  - if `{{hasTransfer}}`
    - div role=“status”
      - svg
      - “{{transfer.title}}”
      - “{{transfer.meta}}”
      - if `{{hasTransferProgress}}`
        - span role=“progressbar”
      - if `{{hasTransferDetail}}` “{{transfer.detail}}”
      - each `{{transferActions}}` as `ta`
        - button type=“button” “{{ta.label}}”
  - if `{{hasNotice}}`
    - div role=“alert”
      - svg
      - “{{noticeTitle}}”
      - each `{{noticeSegs}}` as `n` “{{n.t}}”
  - if `{{isSummary}}`
    - p
      - if `{{isAttention}}` “?”
      - “{{sumText}}”
    - “{{sumElapsed}}”
    - “·”
    - svg
    - “{{sumWorktree}}”
    - if `{{hasDiffStat}}`
      - “+{{diffAdded}}”
      - “−{{diffRemoved}}”
  - if `{{isChangesMessage}}`
    - div role=“status”
      - svg
      - “{{changesMsg.title}}”
      - “{{changesMsg.detail}}”
      - if `{{changesMsg.retry}}`
        - button type=“button” “Retry”
  - if `{{isChangesList}}`
    - nav aria-label=“Changed files”
      - “{{fileCount}} files · relative to HEAD”
      - “+{{diffAdded}}”
      - “−{{diffRemoved}}”
      - each `{{files}}` as `f`
        - button aria-current=“{{f.current}}” type=“button”
          - “{{f.name}}”
          - “{{f.dir}}”
          - if `{{f.hasTag}}` “{{f.tag}}”
          - “{{f.add}}”
          - “{{f.del}}”
      - p “View only. Make code changes with the agent or in the terminal.”
    - section aria-label=“{{diffPath}} changes”
      - “{{diffPath}}”
      - button type=“button” “Open in editor”
      - if `{{diffReadable}}`
        - div role=“table” aria-label=“Unified diff”
          - each `{{diffLines}}` as `d`
            - div role=“row”
              - “{{d.old}}”
              - “{{d.new}}”
              - “{{d.mark}}”
              - “{{d.text}}”
      - if `{{diffUnreadable}}`
        - div role=“status”
          - “{{unreadableTitle}}”
          - “{{unreadableDetail}}”
  - if `{{isChat}}`
    - component **ChatThread**
  - if `{{isTerminalView}}`
    - each `{{lines}}` as `l`
      - each `{{l.segs}}` as `g` “{{g.t}}”
    - if `{{hasMarks}}`
      - div role=“group” aria-label=“Command positions”
        - each `{{markTicks}}` as `mk`
    - if `{{hasMarkHint}}`
      - div role=“status”
        - “{{markHint}}”
        - kbd “{{markHintKbd}}”
    - if `{{hasDrop}}`
      - div role=“region” aria-label=“Release to send file”
        - svg
        - “{{drop.title}}”
        - “{{drop.detail}}”
    - if `{{hasFooter}}`
      - “{{footer}}”
      - if `{{hasFooterMore}}`
        - “{{footerMore}}”
        - kbd “⌘J Next”
  - if `{{hasExit}}`
    - “{{exit}}”
    - button type=“button” “Rerun”
    - button type=“button” “Close pane”
  - if `{{hasInterrupted}}`
    - div role=“status”
      - svg
      - “{{interrupted.title}}”
      - “{{interrupted.detail}}”
      - if `{{hasInterruptedNote}}` “{{interrupted.note}}”
      - button type=“button” “{{interrupted.primary}}”
      - if `{{hasInterruptedSecondary}}`
        - button type=“button” “{{interrupted.secondary}}”
      - button type=“button” “Close pane”
  - if `{{hasOffline}}`
    - div role=“status”
      - “{{offline}}”
      - button type=“button” “Retry”

## Copy

### Template

- “Uncommitted changes relative to HEAD”
- “+{{diffAdded}}”
- “−{{diffRemoved}}”
- “View”
- “Pane menu”
- “?”
- “·”
- “Retry”
- “Changed files”
- “{{fileCount}} files · relative to HEAD”
- “View only. Make code changes with the agent or in the terminal.”
- “{{diffPath}} changes”
- “Open in editor”
- “Unified diff”
- “Command positions”
- “Release to send file”
- “⌘J Next”
- “Rerun”
- “Close pane”

### Script (default data and state-switched copy)

- “@@ -42,9 +42,23 @@ export function Workspace({ layout }: WorkspaceProps) {”
- “return (”
- “<div className="pane-grid" style={{ gap }}>”
- “<div className="pane-grid" data-overview={overview} style={{ gap }}>”
- “{panes.map((pane) => (”
- “compact.has(pane.id)”
- “? <PaneSummary key={pane.id} pane={pane} />”
- “: <PaneCard key={pane.id} pane={pane} focused={pane.id === focused} />”
- “<PaneCard key={pane.id} pane={pane} focused={pane.id === focused} />”
- “Mark them as "unverified items" and advance to done?”
- “Waiting for reply · 4 min”
- “C”
- “X”
- “A”
- “Claude Code”
- “Codex”
- “Antigravity”
- “Shell”
- “SIGO-22 merged into integration branch”
- “Standards and Spec reviews running in parallel.”
- “pnpm check”
- “lint ✓ types ✓ boundaries ✓”
- “❯ 1 Mark as unverified, advance to done”
- “Your last keypress”
- “was not delivered.”
- “SIGO-13 wrap-up”
- “View”
- “Terminal · Chat · Changes”
- “Zoom pane”
- “Resize pane”
- “Font size”
- “Insert file…”
- “⌘⇧O”
- “Close pane (keep running)”
- “⌘W”
- “End terminal”
- “Cancel”
- “Choose again…”
- “Close”
- “View terminal”
- “No uncommitted changes”
- “Relative to HEAD · feat/sigo-13”
- “This terminal is not in a git repository”
- “Current directory ~/Downloads; changes will appear here after you enter a repository”
- “Reading changes timed out”
- “git did not respond within 2 seconds; the terminal is unaffected”
- “Binary file, no preview”
- “docs/design/export/MainCards/default.dark.png · Shows changed line count only”
- “claude · sigo-13 · feat/sigo-13”
- “, process exited”
- “, interrupted”
- “, computer offline”
- “Terminal”
- “Chat”
