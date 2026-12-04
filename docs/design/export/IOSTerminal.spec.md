<!-- Generated, do not edit by hand: after changing the board or the manifest, run pnpm design:generate -->

# iOS · Terminal (IOSTerminal)

- Source: [IOSTerminal.dc.html](../IOSTerminal.dc.html)
- Source hash: `sha256:7a3f7c95188d6027`
- Page title: Sigo iOS Terminal
- Group: iOS
- Preview size: 390 × 844
- Theme: dark / light

## State table

Board attributes (`data-props` in the canvas attribute editor):

| Attribute | Type | Values | Default |
| --- | --- | --- | --- |
| `theme` | enum | dark / light | "dark" |
| `mode` | enum | observe / control | "observe" |
| `prompt` | enum | none / jump / unavailable | "none" |
| `interrupted` | enum | none / resume / shellOnly | "none" |

Manifest records (`docs/design/manifest.json`):

| State | Platform | Implementation | Deviations |
| --- | --- | --- | --- |
| mode=observe / control, prompt=none, interrupted=none | ios | partial | 7 |
| prompt=jump / unavailable | ios | not-started | 0 |
| interrupted=resume / shellOnly | ios | not-started | 0 |

State screenshots (run `pnpm design:render IOSTerminal` into `docs/design/export/IOSTerminal/`, 2×, not committed):

| State | Theme | File |
| --- | --- | --- |
| mode=observe, prompt=none, interrupted=none | dark | `IOSTerminal/mode-observe__prompt-none__interrupted-none.dark.png` |
| mode=observe, prompt=none, interrupted=none | light | `IOSTerminal/mode-observe__prompt-none__interrupted-none.light.png` |
| mode=control, prompt=none, interrupted=none | dark | `IOSTerminal/mode-control__prompt-none__interrupted-none.dark.png` |
| mode=control, prompt=none, interrupted=none | light | `IOSTerminal/mode-control__prompt-none__interrupted-none.light.png` |
| prompt=jump | dark | `IOSTerminal/prompt-jump.dark.png` |
| prompt=jump | light | `IOSTerminal/prompt-jump.light.png` |
| prompt=unavailable | dark | `IOSTerminal/prompt-unavailable.dark.png` |
| prompt=unavailable | light | `IOSTerminal/prompt-unavailable.light.png` |
| interrupted=resume | dark | `IOSTerminal/interrupted-resume.dark.png` |
| interrupted=resume | light | `IOSTerminal/interrupted-resume.light.png` |
| interrupted=shellOnly | dark | `IOSTerminal/interrupted-shellOnly.dark.png` |
| interrupted=shellOnly | light | `IOSTerminal/interrupted-shellOnly.light.png` |

## Shared components

Does not reference shared components.

## Token

`--accent`, `--accent-dim`, `--elevation-overlay`, `--fg`, `--fg-disabled`, `--fg-muted`, `--fg-on-accent`, `--fg-on-tooltip`, `--fg-subtle`, `--fg-terminal`, `--fg-terminal-dim`, `--fill-key`, `--fill-key-active`, `--line-glass`, `--line-glass-highlight`, `--status-attention`, `--status-done`, `--surface-card`, `--surface-glass`, `--surface-terminal`, `--surface-tooltip`

## Structure

Only semantic elements, control flow (if / each) and component references are kept; pure layout div and span are omitted, and icons only record svg.

- a aria-label=“Back to Inbox” → IOSInbox
  - svg
- “SIGO-13 wrap-up”
- “sigo · sigo-13”
- span aria-label=“Pane 1 of 3”
- button aria-label=“Panes in tab: 3, current is left” type=“button”
- button aria-label=“More” type=“button”
  - svg
- div role=“group” aria-label=“View”
  - “Terminal”
  - a → IOSChat “Chat”
- if `{{showPeerNote}}` “MacBook Pro typed just now”
- if `{{observing}}`
  - pre aria-label=“{{frameLabel}}”
    - “SIGO-22 merged into integration branch”
    - “5a993123”
    - “, Standards and Spec reviews ran in parallel”
    - “●”
    - “pnpm check”
    - “lint ✓ types ✓ boundaries ✓ tests 412 passed · 0 fail”
    - “●”
    - “Subtask status”
    - “SIGO-19 mobile forms done merged 9ff0c9f7 2 day”
    - “SIGO-20 mobile overlays done merged bdadb3f1 2 day”
    - “SIGO-21 mobile display done merged abca62a0 1 day”
    - “SIGO-22 completeness done merged 5d1375e7 4 hou”
    - “Ready to tick SIGO-13 in the issue tracker for acceptance. Android only verified to the pairing page, observing / take control / input untested on device.”
    - “?”
    - “Mark them as unverified and move to done?”
    - “❯ 1 Mark as unverified, move to done”
    - “2 Wait for me to finish Android testing”
    - “3 Other reply…”
  - div aria-label=“Viewport position: left, 148 columns total”
- if `{{agentFrame}}`
  - pre
    - “SIGO-21 display done”
    - “SIGO-22 complete done”
    - “Ready to tick SIGO-13 in the issue tracker for acceptance. Android only verified to the pairing page, observing / take control / input untested on device.”
    - “?”
    - “Mark them as unverified and move to done?”
    - “❯ 1 Mark as unverified, move to done”
    - “2 Wait for me to finish Android testing”
    - “3 Other reply…”
    - “⏎ confirm · esc cancel”
- if `{{shellFrame}}`
  - pre
    - each `{{shellLines}}` as `l`
      - “{{l.prompt}}”
      - “{{l.text}}”
- if `{{showToast}}`
  - div role=“status”
    - svg
    - “This shell did not report command positions”
- if `{{showKeysPage1}}`
  - div role=“toolbar” aria-label=“Terminal keys, page 1 of 3”
    - each `{{keys}}` as `k`
      - button type=“button” “{{k.glyph}}”
    - button aria-label=“Arrow keys, hold to drag” type=“button”
      - svg
  - button aria-label=“Enter” type=“button”
    - svg
- if `{{showKeysPage2}}`
  - div role=“toolbar” aria-label=“Terminal keys, page 2 of 3”
    - each `{{navKeys}}` as `k`
      - button type=“button” “{{k.glyph}}”
    - button aria-label=“Previous command” type=“button”
      - svg
    - button aria-label=“Next command” type=“button”
      - svg
  - button aria-label=“Enter” type=“button”
    - svg
- if `{{showInterrupted}}`
  - section
    - svg
    - h2 “{{interruptedTitle}}”
    - “{{interruptedMeta}}”
    - if `{{noResume}}` “No resumable conversation found”
    - if `{{canResume}}`
      - button type=“button” “Resume Claude conversation”
      - button type=“button” “Open shell in original directory”
    - if `{{noResume}}`
      - button type=“button” “Open shell in original directory”
- if `{{showInput}}`
  - button aria-label=“Attach image or paste screenshot” type=“button”
    - svg
  - label “Reply”
  - input type=“text” placeholder=“{{placeholder}}”
  - if `{{observing}}`
    - button aria-label=“Show terminal keys” type=“button”
      - svg
  - button aria-label=“Dictation” type=“button”
    - svg
  - button aria-label=“Send” type=“button”
    - svg

## Copy

### Template

- “Back to Inbox”
- “SIGO-13 wrap-up”
- “sigo · sigo-13”
- “Pane 1 of 3”
- “Panes in tab: 3, current is left”
- “More”
- “View”
- “Terminal”
- “Chat”
- “MacBook Pro typed just now”
- “SIGO-22 merged into integration branch”
- “5a993123”
- “, Standards and Spec reviews ran in parallel”
- “●”
- “pnpm check”
- “lint ✓ types ✓ boundaries ✓ tests 412 passed · 0 fail”
- “Subtask status”
- “SIGO-19 mobile forms done merged 9ff0c9f7 2 day”
- “SIGO-20 mobile overlays done merged bdadb3f1 2 day”
- “SIGO-21 mobile display done merged abca62a0 1 day”
- “SIGO-22 completeness done merged 5d1375e7 4 hou”
- “Ready to tick SIGO-13 in the issue tracker for acceptance. Android only verified to the pairing page, observing / take control / input untested on device.”
- “?”
- “Mark them as unverified and move to done?”
- “❯ 1 Mark as unverified, move to done”
- “2 Wait for me to finish Android testing”
- “3 Other reply…”
- “Viewport position: left, 148 columns total”
- “SIGO-21 display done”
- “SIGO-22 complete done”
- “⏎ confirm · esc cancel”
- “This shell did not report command positions”
- “Terminal keys, page 1 of 3”
- “Arrow keys, hold to drag”
- “Enter”
- “Terminal keys, page 2 of 3”
- “Previous command”
- “Next command”
- “No resumable conversation found”
- “Resume Claude conversation”
- “Open shell in original directory”
- “Attach image or paste screenshot”
- “Reply”
- “Show terminal keys”
- “Dictation”
- “Send”

### Script (default data and state-switched copy)

- “⇧tab”
- “~/repos/sigo (main) ❯”
- “tests 412 passed · 0 fail”
- “Done in 48.2s”
- “git status --short”
- “M GLOSSARY.md”
- “M docs/design/IOSTerminal.dc.html”
- “git diff --stat”
- “GLOSSARY.md \| 6 ++++--”
- “docs/design/IOSTerminal.dc.html \| 41 ++++++++++++++++------”
- “pnpm design:check”
- “design:check passed”
- “Last terminal frame (interrupted)”
- “Terminal frame”
- “Interrupted · computer restarted”
- “Today 09:12 · ~/repos/sigo”
- “Reply, ⏎ to send”
