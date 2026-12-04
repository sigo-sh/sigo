<!-- Generated, do not edit by hand: after changing the board or the manifest, run pnpm design:generate -->

# Web · Terminal keyboard entry and exit (TerminalKeyboardAccess)

- Source: [TerminalKeyboardAccess.dc.html](../TerminalKeyboardAccess.dc.html)
- Source hash: `sha256:95a4323982206ef1`
- Page title: Terminal keyboard entry and exit
- Group: Desktop / Web
- Preview size: 1440 × 900
- Theme: dark / light

## State table

Board attributes (`data-props` in the canvas attribute editor):

| Attribute | Type | Values | Default |
| --- | --- | --- | --- |
| `theme` | enum | dark / light | "dark" |
| `platform` | enum | desktop / web | "web" |
| `state` | enum | uncalibrated / testing / notReceived / received / ready / input / output / menu | "uncalibrated" |

Manifest records (`docs/design/manifest.json`):

| State | Platform | Implementation | Deviations |
| --- | --- | --- | --- |
| platform=web, state=uncalibrated / testing / notReceived / received / ready / input / output / menu | web | partial | 6 |
| platform=desktop, state=ready / input / output / menu | desktop | partial | 5 |

State screenshots (run `pnpm design:render TerminalKeyboardAccess` into `docs/design/export/TerminalKeyboardAccess/`, 2×, not committed):

| State | Theme | File |
| --- | --- | --- |
| platform=web, state=uncalibrated | dark | `TerminalKeyboardAccess/platform-web__state-uncalibrated.dark.png` |
| platform=web, state=uncalibrated | light | `TerminalKeyboardAccess/platform-web__state-uncalibrated.light.png` |
| platform=web, state=testing | dark | `TerminalKeyboardAccess/platform-web__state-testing.dark.png` |
| platform=web, state=testing | light | `TerminalKeyboardAccess/platform-web__state-testing.light.png` |
| platform=web, state=notReceived | dark | `TerminalKeyboardAccess/platform-web__state-notReceived.dark.png` |
| platform=web, state=notReceived | light | `TerminalKeyboardAccess/platform-web__state-notReceived.light.png` |
| platform=web, state=received | dark | `TerminalKeyboardAccess/platform-web__state-received.dark.png` |
| platform=web, state=received | light | `TerminalKeyboardAccess/platform-web__state-received.light.png` |
| platform=web, state=ready | dark | `TerminalKeyboardAccess/platform-web__state-ready.dark.png` |
| platform=web, state=ready | light | `TerminalKeyboardAccess/platform-web__state-ready.light.png` |
| platform=web, state=input | dark | `TerminalKeyboardAccess/platform-web__state-input.dark.png` |
| platform=web, state=input | light | `TerminalKeyboardAccess/platform-web__state-input.light.png` |
| platform=web, state=output | dark | `TerminalKeyboardAccess/platform-web__state-output.dark.png` |
| platform=web, state=output | light | `TerminalKeyboardAccess/platform-web__state-output.light.png` |
| platform=web, state=menu | dark | `TerminalKeyboardAccess/platform-web__state-menu.dark.png` |
| platform=web, state=menu | light | `TerminalKeyboardAccess/platform-web__state-menu.light.png` |
| platform=desktop, state=ready | dark | `TerminalKeyboardAccess/platform-desktop__state-ready.dark.png` |
| platform=desktop, state=ready | light | `TerminalKeyboardAccess/platform-desktop__state-ready.light.png` |
| platform=desktop, state=input | dark | `TerminalKeyboardAccess/platform-desktop__state-input.dark.png` |
| platform=desktop, state=input | light | `TerminalKeyboardAccess/platform-desktop__state-input.light.png` |
| platform=desktop, state=output | dark | `TerminalKeyboardAccess/platform-desktop__state-output.dark.png` |
| platform=desktop, state=output | light | `TerminalKeyboardAccess/platform-desktop__state-output.light.png` |
| platform=desktop, state=menu | dark | `TerminalKeyboardAccess/platform-desktop__state-menu.dark.png` |
| platform=desktop, state=menu | light | `TerminalKeyboardAccess/platform-desktop__state-menu.light.png` |

## Shared components

- **DeskShell** (platform={{platform}}, theme={{theme}})
- **TerminalViewport** (theme={{theme}}, state=latest)

## Token

`--accent`, `--elevation-lift`, `--elevation-modal`, `--elevation-overlay`, `--fg`, `--fg-muted`, `--fg-on-accent`, `--fg-subtle`, `--fill-faint`, `--fill-regular`, `--fill-scrim`, `--fill-selected`, `--font-sans`, `--line-focus`, `--line-hair`, `--line-overlay`, `--radius-capsule`, `--radius-card`, `--radius-inner`, `--radius-panel`, `--surface-card`, `--surface-ground`, `--surface-popover`, `--surface-terminal`

## Structure

Only semantic elements, control flow (if / each) and component references are kept; pure layout div and span are omitted, and icons only record svg.

- component **DeskShell**
- section
  - header
    - h1 “zsh”
  - div role=“{{outputRole}}” aria-label=“{{outputLabel}}”
    - component **TerminalViewport**
  - nav aria-label=“Terminal toolbar”
    - button aria-label=“Pane menu” aria-expanded=“{{menuExpanded}}” type=“button” “Pane menu”
  - p
    - if `{{needsCalibration}}` “Before entering, test the exit shortcut. You can still view output during calibration.”
    - if `{{canEnter}}`
      - “Press”
      - kbd “Enter”
      - “to type. While typing, press”
      - kbd “{{exitKey}}”
      - “to return to the output area. Press”
      - kbd “Tab”
      - “to reach the pane toolbar.”
    - if `{{inputActive}}`
      - “Typing in the terminal. Press”
      - kbd “{{exitKey}}”
      - “to return to the output area.”
  - if `{{needsCalibration}}`
    - button type=“button” “Calibrate exit key”
  - if `{{canEnter}}`
    - button type=“button” “Enter terminal input”
    - if `{{isWeb}}`
      - button type=“button” “Recalibrate exit key”
  - if `{{menuOpen}}`
    - div role=“menu” aria-label=“Pane menu”
      - button role=“menuitem” type=“button” “Expand pane”
      - button role=“menuitem” type=“button” “Font size”
      - button role=“menuitem” type=“button” “Close pane (keep running)”
      - button role=“menuitem” type=“button” “End terminal”
- if `{{calibrationOpen}}`
  - section role=“dialog” aria-modal=“true”
    - h2 “Calibrate exit shortcut”
    - p “Press the exit combination in the area below. Terminal keyboard input is enabled only after you confirm it works.”
    - div role=“region” aria-label=“Test exit combination”
      - kbd “{{testCombination}}”
    - p role=“status” “{{calibrationStatus}}”
    - button type=“button” “Cancel, keep viewing”
    - if `{{calibrationReceived}}`
      - button type=“button” “Save exit shortcut”
    - if `{{calibrationFailed}}`
      - button type=“button” “Try another combination”

## Copy

### Template

- “zsh”
- “Terminal toolbar”
- “Pane menu”
- “Before entering, test the exit shortcut. You can still view output during calibration.”
- “Press”
- “Enter”
- “to type. While typing, press”
- “to return to the output area. Press”
- “Tab”
- “to reach the pane toolbar.”
- “Typing in the terminal. Press”
- “to return to the output area.”
- “Calibrate exit key”
- “Enter terminal input”
- “Recalibrate exit key”
- “Expand pane”
- “Font size”
- “Close pane (keep running)”
- “End terminal”
- “Calibrate exit shortcut”
- “Press the exit combination in the area below. Terminal keyboard input is enabled only after you confirm it works.”
- “Test exit combination”
- “Cancel, keep viewing”
- “Save exit shortcut”
- “Try another combination”

### Script (default data and state-switched copy)

- “Ctrl + Shift + F12”
- “Combination received. Confirm that the browser, system, and assistive technology took no other action before saving.”
- “No combination received. It may have been handled by the system, browser, or assistive technology. Try another combination, or return to the output area.”
- “Waiting for a test press in this area.”
- “Terminal input”
- “Terminal output”
- “Shift + Escape”
