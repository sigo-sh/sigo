---
board: DeskShell
component: apps/web/src/features/workbench/desk-shell.tsx#DeskShell
---

# DeskShell

Full-window shell for the Desktop / Web workbench: sidebar (Inbox / Spaces), tab bar, pane grid, and status bar. Board [DeskShell](../../../../../docs/design/DeskShell.dc.html), reused by `MainCards`, `MainChat`, `DeskStatePanes`, `DeskPalette`, `DeskNewTerminal`, `DeskAddPhone`, and `DeskStateCoreLost`; design decisions [0010](../../../../../docs/design/decisions/0010-sidebar-inbox-spaces.md), [0021](../../../../../docs/design/decisions/0021-pane-card-shell.md), and [0022](../../../../../docs/design/decisions/0022-pane-card-geometry.md). In code, `DeskShell` (`desk-shell.tsx`) owns the outer grid, sidebar collapse, and main-area dimming; `WorkbenchSidebar` renders the sidebar, and `Workspace` or the standalone terminal page supplies the tab bar, pane area, and `WorkbenchStatusBar`.

## Structure

- Root: full-window grid on `surface-ground`; the main area has no outer border and places the tab bar, pane grid, and status bar directly on the canvas (decisions 0055 / 0058). Without a sidebar the root acts as a transparent `contents` wrapper.
- Sidebar: flat full-height rail (264px wide, flush with window edges, on `surface-ground`, decision 0058) with no divider line. Top 52px row has window traffic lights (`platform=desktop` only), collapse, and new-terminal (`+`) actions above a full-width capsule Search button (`⌘K`). Group headers are 12 / 600 `fg-subtle` separated by whitespace without persistent disclosure chevrons. Spaces sits on top (capped at 45%) and Inbox fills the remaining height below. Space rows are height 34 with a 22px `tile-*` rounded square (`radius-tile`); selected rows use `radius-row` with `fill-selected`. Linked-worktree child rows are height 28, indented, show one name (branch if identical to tail, otherwise name, with the other in tooltip) and an aggregated status dot. Inbox rows are single-line (height 30: leading bare 16px agent brand SVG or Bot dot-avatar on Bot task rows, title, space or Bot name, optional pin, time, trailing Sigo status glyph that fades to `⋯` on hover/focus, decision 0062), putting the `Needs you` question in tooltip and `aria-description`; nested sub-agent rows (height 24) follow the same rhythm with a leading 14px agent icon and trailing status glyph; `⌘J` sits on the Inbox header right and the header count badge appears only when collapsed (decision 0051). Bottom 60px borderless footer shows 30px avatar + account name + `Add phone` + `Settings` when signed in, or `Add phone` + `Account` + `Settings` when signed out.
- Tab bar: height 52; Space tile (20px) and name appear on the left only when the sidebar is collapsed; `role="tablist"` capsule on `fill-regular` with a flat `fill-segment-on` active tab thumb (no shadow, decision 0059); circular new-tab button right after the track; right side stays empty (observer presence moved to the bottom status bar).
- Pane area: tiles [PaneCard](../../ui/pane-card.spec.md) cards with a 6px gap (tightened to 4px above 4 panes); a single pane or standalone terminal renders as a focused card with 6px margin. When `dimMain` is true, the tab bar and pane grid dim to 45%, desaturate, and ignore pointer events while the sidebar and status bar stay live; `workNotice` floats as a non-blocking alert card above the pane area.
- Status bar: height 30; online computers count, inline observer presence (`iPhone is observing`), focused terminal `worktree · branch`, and right-aligned `⌘J Next needs you` / `⌘K Commands`.

## Variants

- `platform=desktop`: draws macOS window controls; Settings entry is labeled `Settings`.
- `platform=web`: omits window controls; otherwise identical.

## States

- `focus`: claude / zsh / dev
- `claudeView`: terminal / chat / changes
- `requestMode`: options / terminal
- `platform`: desktop / web
- `bots`: off / empty / populated / localOffline / quotaExhausted
- `sidebarCollapsed`: true / false

`bots` controls the sidebar Bots section (decisions 0051 / 0054): `off` shows the pre-bots shell; the other four render the flat Bots section above Spaces, bot task rows in Inbox, and the bottom-left account row. `focus` selects the focused demo pane; `claudeView` switches the claude card view; `requestMode` passes through to the chat request card. When `sidebarCollapsed` is true, the sidebar hides and the top bar shows window controls (desktop), expand button, and the current Space name (omitted from the top bar when expanded per decision 0055).

## Motion

- On wide viewports (`>720px`), toggling `sidebarCollapsed` animates the sidebar grid column between `264px` and `0px` (`--duration-moderate` `250ms` expand, `--duration-base` `200ms` collapse, `--ease-emphasized`; ADR-0010 Addendum), synchronized with desktop traffic-light `padding-left` clearance and collapsed tab-bar leading controls so tabs glide monotonically without jumping or crossing behind traffic lights.
- The sidebar inner track stays fixed at `264px` anchored to the moving right edge so content slides cleanly out the left window edge without wrapping; sidebar header controls fade out faster (`--duration-instant`) to clear before passing beneath macOS traffic lights.
- Initial mount in a persisted collapsed state settles immediately with no animation; `prefers-reduced-motion: reduce` collapses transition durations to `0.01ms` via `reduced-motion.css`; narrow stacked viewports (`<=720px`) toggle instantaneously.
- While the sidebar column is transitioning, `CanvasStage` keeps updating pane card bounds and canvas layout every frame while deferring foreground PTY grid resizes until `transitionend`, avoiding per-frame `SIGWINCH` bursts.
- On collapse, the sidebar becomes `inert` and `aria-hidden="true"` immediately (transferring focus to the expand button if focus was inside the sidebar, without disturbing terminal focus) and gains `visibility: hidden` once settled while staying mounted for `⌘J` and live layout watchers.

## Props mapping

| Board              | Code                                 | Notes                                                                             |
| ------------------ | ------------------------------------ | --------------------------------------------------------------------------------- |
| `focus`            | `CoreWorkspace` internal state       | Focused pane is local view state rather than an external prop                     |
| `claudeView`       | —                                    | Chat view is not yet implemented in code (SIGO-142)                               |
| `requestMode`      | —                                    | Same as above                                                                     |
| `platform`         | `desktopWorkbench` (module constant) | Detected from runtime environment rather than passed as a prop                    |
| `panes`            | `directory` + `useLayout`            | Code builds panes from core directory and layout tree                             |
| `viewer`           | `ViewerPresence` (status bar)        | Derived from live viewers and shown in the bottom status bar                      |
| `sidebarCollapsed` | `DeskShell.sidebarCollapsed`         | Shows Space tile and name on the left of the top bar when collapsed               |
| `offlineMachine`   | `CoreLinkContext.computer`           | Passed via context from `workbench-page.tsx`                                      |
| `offlineFor`       | `CoreLinkContext.computer.since`     | Code passes timestamp and formats copy in the component                           |
| `dimMain`          | `DeskShell.dimMain`                  | Sets `data-core="lost"` on the root to dim the main area                          |
| `workNotice`       | `notices` (`DesktopCoreLost`)        | Rendered inside the `notices` slot at the top of the pane area                    |
| `grid`             | —                                    | Board-only overview grid helper; code renders from the layout tree                |
| `diffStats`        | —                                    | Diff stats are not yet implemented in code (decision 0038)                        |
| `inbox`            | —                                    | Inbox pinning and row menu are not yet implemented (SIGO-278)                     |
| `paneProps`        | —                                    | Board-only overlay for demo PaneCard states                                       |
| `toast`            | `sonner` `toast`                     | Undo-close toast is not yet implemented (SIGO-280); code uses global toast        |
| `bots`             | —                                    | Bots section, Inbox bot tasks, and account row are not yet implemented (SIGO-309) |
| `botSelected`      | —                                    | Highlighting active bot conversation in sidebar is not yet implemented (SIGO-309) |
| `plan`             | —                                    | Account row plan badge (`Pro` / `Trial`) is not yet implemented (SIGO-309)        |
| `botAdd`           | —                                    | Board-only helper to prepend a newly created bot                                  |

## Tokens

- `surface-canvas`: window background
- `surface-vibrancy`: floating sidebar translucent material
- `elevation-sidebar`: sidebar hairline border and soft shadow
- `surface-float`: active tab slider (with `line-hair` border)
- `fill-regular`: search field background
- `radius-panel`: sidebar and pane card corner radius
- `radius-row`: sidebar row corner radius
- `radius-tile`: Space tile corner radius
- `surface-card`: focused card and `workNotice` surface
- `surface-card-dim`: unfocused card surface
- `elevation-lift`: `workNotice` shadow
- `fill-selected`: selected sidebar row
- `fill-segment`: tab bar track and capsule fill
- `fg`: primary text
- `fg-muted`: secondary sidebar text
- `fg-subtle`: group headers and counts
- `line`: keycap border
- `line-hair`: subtle dividers inside sidebar groups
- `accent`: primary buttons and links
- `fg-on-accent`: primary button text
- `tile-1`: Space tile color (`tile-1`…`tile-4`)
- `fg-on-tile-1`: Space tile initial letter
- `status-attention`: Inbox `Needs you` icon
- `status-active`: `In progress` icon
- `status-done`: `Done` icon and online dot
- `danger`: offline and error states

## Accessibility

- Sidebar is `aside` with `aria-label="Inbox and Spaces"`; tab bar uses `role="tablist"` with `role="tab"` + `aria-selected`.
- Each pane card follows `pane-card.spec.md`; dimmed main area is `aria-hidden` and non-focusable when `dimMain` is true.
- `workNotice` uses `role="alert"`; icon buttons have `aria-label` (`Collapse sidebar`, `New tab`, `Settings`, `Account & devices`).

## Do not

- Do not draw shell divider lines or add custom wallpaper behind the shell.
- Do not use colored dots for unread state; use font weight (decision 0009). Blue is reserved for `In progress`.
- `workNotice` is non-blocking: do not use `elevation-modal` or a scrim, and use `danger` (not amber) for its warning icon.
- Do not write literal color values.

## Deviations

Recorded under `DeskShell` in the manifest (SIGO-141):

- `DeskShell` only owns the outer grid, `sidebarCollapsed`, and `dimMain`; `focus`, `panes`, `viewer`, `offlineMachine`/`offlineFor`, and `grid` come from data/context, `platform` from `WorkbenchContext`, and `workNotice` via the `Workspace` `notices` slot.
- Bots section, Inbox bot tasks, and plan tag are not yet implemented (SIGO-309).
- Chat view (`claudeView=chat`, `requestMode`) is not yet implemented.
