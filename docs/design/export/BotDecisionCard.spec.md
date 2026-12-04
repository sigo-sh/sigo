<!-- Generated, do not edit by hand: after changing the board or the manifest, run pnpm design:generate -->

# Component · BotDecisionCard bot decision card (BotDecisionCard)

- Source: [BotDecisionCard.dc.html](../BotDecisionCard.dc.html)
- Source hash: `sha256:d0dad5fea396c58a`
- Page title: Component · Bot decision card
- Group: Shared components
- Preview size: 640 × 1000
- Theme: dark / light

## State table

Board attributes (`data-props` in the canvas attribute editor):

| Attribute | Type | Values | Default |
| --- | --- | --- | --- |
| `theme` | enum | dark / light | "dark" |
| `platform` | enum | desk / ios | "desk" |
| `kind` | enum | question / guardrail / delivery / failed / setting | "delivery" |
| `state` | enum | open / resolved / resolvedElsewhere / stale | "open" |
| `preview` | enum | ready / unavailable / asleep | "ready" |
| `item` | data | — | — |

Manifest records (`docs/design/manifest.json`):

| State | Platform | Implementation | Deviations |
| --- | --- | --- | --- |
| platform=desk, kind=question / guardrail / delivery / failed / setting, state=open | desktop | not-started | 0 |
| platform=desk, kind=guardrail / delivery, state=resolved / resolvedElsewhere / stale | desktop | not-started | 0 |
| platform=desk, kind=delivery, state=open, preview=ready / unavailable / asleep | desktop | not-started | 0 |
| platform=ios, kind=question / guardrail / delivery / failed / setting, state=open | ios | not-started | 0 |
| platform=ios, kind=guardrail / delivery, state=resolved / resolvedElsewhere / stale | ios | not-started | 0 |
| platform=ios, kind=delivery, state=open, preview=ready / unavailable / asleep | ios | not-started | 0 |

State screenshots (run `pnpm design:render BotDecisionCard` into `docs/design/export/BotDecisionCard/`, 2×, not committed):

| State | Theme | File |
| --- | --- | --- |
| platform=desk, kind=question, state=open | dark | `BotDecisionCard/platform-desk__kind-question__state-open.dark.png` |
| platform=desk, kind=question, state=open | light | `BotDecisionCard/platform-desk__kind-question__state-open.light.png` |
| platform=desk, kind=guardrail, state=open | dark | `BotDecisionCard/platform-desk__kind-guardrail__state-open.dark.png` |
| platform=desk, kind=guardrail, state=open | light | `BotDecisionCard/platform-desk__kind-guardrail__state-open.light.png` |
| platform=desk, kind=delivery, state=open | dark | `BotDecisionCard/platform-desk__kind-delivery__state-open.dark.png` |
| platform=desk, kind=delivery, state=open | light | `BotDecisionCard/platform-desk__kind-delivery__state-open.light.png` |
| platform=desk, kind=failed, state=open | dark | `BotDecisionCard/platform-desk__kind-failed__state-open.dark.png` |
| platform=desk, kind=failed, state=open | light | `BotDecisionCard/platform-desk__kind-failed__state-open.light.png` |
| platform=desk, kind=setting, state=open | dark | `BotDecisionCard/platform-desk__kind-setting__state-open.dark.png` |
| platform=desk, kind=setting, state=open | light | `BotDecisionCard/platform-desk__kind-setting__state-open.light.png` |
| platform=desk, kind=guardrail, state=resolved | dark | `BotDecisionCard/platform-desk__kind-guardrail__state-resolved.dark.png` |
| platform=desk, kind=guardrail, state=resolved | light | `BotDecisionCard/platform-desk__kind-guardrail__state-resolved.light.png` |
| platform=desk, kind=guardrail, state=resolvedElsewhere | dark | `BotDecisionCard/platform-desk__kind-guardrail__state-resolvedElsewhere.dark.png` |
| platform=desk, kind=guardrail, state=resolvedElsewhere | light | `BotDecisionCard/platform-desk__kind-guardrail__state-resolvedElsewhere.light.png` |
| platform=desk, kind=guardrail, state=stale | dark | `BotDecisionCard/platform-desk__kind-guardrail__state-stale.dark.png` |
| platform=desk, kind=guardrail, state=stale | light | `BotDecisionCard/platform-desk__kind-guardrail__state-stale.light.png` |
| platform=desk, kind=delivery, state=resolved | dark | `BotDecisionCard/platform-desk__kind-delivery__state-resolved.dark.png` |
| platform=desk, kind=delivery, state=resolved | light | `BotDecisionCard/platform-desk__kind-delivery__state-resolved.light.png` |
| platform=desk, kind=delivery, state=resolvedElsewhere | dark | `BotDecisionCard/platform-desk__kind-delivery__state-resolvedElsewhere.dark.png` |
| platform=desk, kind=delivery, state=resolvedElsewhere | light | `BotDecisionCard/platform-desk__kind-delivery__state-resolvedElsewhere.light.png` |
| platform=desk, kind=delivery, state=stale | dark | `BotDecisionCard/platform-desk__kind-delivery__state-stale.dark.png` |
| platform=desk, kind=delivery, state=stale | light | `BotDecisionCard/platform-desk__kind-delivery__state-stale.light.png` |
| platform=desk, kind=delivery, state=open, preview=ready | dark | `BotDecisionCard/platform-desk__kind-delivery__state-open__preview-ready.dark.png` |
| platform=desk, kind=delivery, state=open, preview=ready | light | `BotDecisionCard/platform-desk__kind-delivery__state-open__preview-ready.light.png` |
| platform=desk, kind=delivery, state=open, preview=unavailable | dark | `BotDecisionCard/platform-desk__kind-delivery__state-open__preview-unavailable.dark.png` |
| platform=desk, kind=delivery, state=open, preview=unavailable | light | `BotDecisionCard/platform-desk__kind-delivery__state-open__preview-unavailable.light.png` |
| platform=desk, kind=delivery, state=open, preview=asleep | dark | `BotDecisionCard/platform-desk__kind-delivery__state-open__preview-asleep.dark.png` |
| platform=desk, kind=delivery, state=open, preview=asleep | light | `BotDecisionCard/platform-desk__kind-delivery__state-open__preview-asleep.light.png` |
| platform=ios, kind=question, state=open | dark | `BotDecisionCard/platform-ios__kind-question__state-open.dark.png` |
| platform=ios, kind=question, state=open | light | `BotDecisionCard/platform-ios__kind-question__state-open.light.png` |
| platform=ios, kind=guardrail, state=open | dark | `BotDecisionCard/platform-ios__kind-guardrail__state-open.dark.png` |
| platform=ios, kind=guardrail, state=open | light | `BotDecisionCard/platform-ios__kind-guardrail__state-open.light.png` |
| platform=ios, kind=delivery, state=open | dark | `BotDecisionCard/platform-ios__kind-delivery__state-open.dark.png` |
| platform=ios, kind=delivery, state=open | light | `BotDecisionCard/platform-ios__kind-delivery__state-open.light.png` |
| platform=ios, kind=failed, state=open | dark | `BotDecisionCard/platform-ios__kind-failed__state-open.dark.png` |
| platform=ios, kind=failed, state=open | light | `BotDecisionCard/platform-ios__kind-failed__state-open.light.png` |
| platform=ios, kind=setting, state=open | dark | `BotDecisionCard/platform-ios__kind-setting__state-open.dark.png` |
| platform=ios, kind=setting, state=open | light | `BotDecisionCard/platform-ios__kind-setting__state-open.light.png` |
| platform=ios, kind=guardrail, state=resolved | dark | `BotDecisionCard/platform-ios__kind-guardrail__state-resolved.dark.png` |
| platform=ios, kind=guardrail, state=resolved | light | `BotDecisionCard/platform-ios__kind-guardrail__state-resolved.light.png` |
| platform=ios, kind=guardrail, state=resolvedElsewhere | dark | `BotDecisionCard/platform-ios__kind-guardrail__state-resolvedElsewhere.dark.png` |
| platform=ios, kind=guardrail, state=resolvedElsewhere | light | `BotDecisionCard/platform-ios__kind-guardrail__state-resolvedElsewhere.light.png` |
| platform=ios, kind=guardrail, state=stale | dark | `BotDecisionCard/platform-ios__kind-guardrail__state-stale.dark.png` |
| platform=ios, kind=guardrail, state=stale | light | `BotDecisionCard/platform-ios__kind-guardrail__state-stale.light.png` |
| platform=ios, kind=delivery, state=resolved | dark | `BotDecisionCard/platform-ios__kind-delivery__state-resolved.dark.png` |
| platform=ios, kind=delivery, state=resolved | light | `BotDecisionCard/platform-ios__kind-delivery__state-resolved.light.png` |
| platform=ios, kind=delivery, state=resolvedElsewhere | dark | `BotDecisionCard/platform-ios__kind-delivery__state-resolvedElsewhere.dark.png` |
| platform=ios, kind=delivery, state=resolvedElsewhere | light | `BotDecisionCard/platform-ios__kind-delivery__state-resolvedElsewhere.light.png` |
| platform=ios, kind=delivery, state=stale | dark | `BotDecisionCard/platform-ios__kind-delivery__state-stale.dark.png` |
| platform=ios, kind=delivery, state=stale | light | `BotDecisionCard/platform-ios__kind-delivery__state-stale.light.png` |
| platform=ios, kind=delivery, state=open, preview=ready | dark | `BotDecisionCard/platform-ios__kind-delivery__state-open__preview-ready.dark.png` |
| platform=ios, kind=delivery, state=open, preview=ready | light | `BotDecisionCard/platform-ios__kind-delivery__state-open__preview-ready.light.png` |
| platform=ios, kind=delivery, state=open, preview=unavailable | dark | `BotDecisionCard/platform-ios__kind-delivery__state-open__preview-unavailable.dark.png` |
| platform=ios, kind=delivery, state=open, preview=unavailable | light | `BotDecisionCard/platform-ios__kind-delivery__state-open__preview-unavailable.light.png` |
| platform=ios, kind=delivery, state=open, preview=asleep | dark | `BotDecisionCard/platform-ios__kind-delivery__state-open__preview-asleep.dark.png` |
| platform=ios, kind=delivery, state=open, preview=asleep | light | `BotDecisionCard/platform-ios__kind-delivery__state-open__preview-asleep.light.png` |

## Shared components

Does not reference shared components.

## Token

`--accent`, `--accent-dim`, `--danger`, `--elevation-rest`, `--fg`, `--fg-diff-added`, `--fg-diff-removed`, `--fg-disabled`, `--fg-muted`, `--fg-on-accent`, `--fg-subtle`, `--fg-terminal`, `--fg-terminal-dim`, `--fill-chip`, `--fill-faint`, `--fill-key`, `--fill-regular`, `--fill-segment`, `--fill-strong`, `--font-mono`, `--font-sans`, `--line-hair`, `--radius-capsule`, `--radius-card`, `--radius-inner`, `--radius-tile`, `--status-attention`, `--status-attention-dim`, `--status-attention-ring`, `--status-done`, `--surface-card`, `--surface-card-dim`, `--surface-float`, `--surface-ground`, `--surface-terminal`

## Structure

Only semantic elements, control flow (if / each) and component references are kept; pure layout div and span are omitted, and icons only record svg.

- section aria-label=“{{ariaLabel}}”
  - if `{{isLine}}`
    - if `{{isElsewhere}}`
      - svg
    - if `{{isResolved}}`
      - svg
    - “{{lineText}}”
    - “{{task}}”
    - “{{lineTime}}”
  - if `{{isFull}}`
    - header
      - if `{{isQuestion}}`
        - svg
      - if `{{isGuardrail}}`
        - svg
      - if `{{isDelivery}}`
        - svg
      - if `{{isFailed}}`
        - svg
      - if `{{isSetting}}`
        - svg
      - “{{kindLabel}}”
      - “{{task}}”
      - h3 “{{title}}”
      - if `{{hasDiff}}`
        - “+142”
        - “−38”
      - “{{meta}}”
      - if `{{hasTerminal}}`
        - button type=“button”
          - svg
          - “Open terminal”
    - if `{{isStale}}`
      - p
        - svg
        - “{{staleNote}}”
    - if `{{isQuestion}}`
      - p “Chrome also fails intermittently on repro. Fix only Safari this time, or both?”
      - div role=“group” aria-label=“Quick options”
        - each `{{options}}` as `o`
          - button type=“button”
            - “{{o.key}}”
            - “{{o.text}}”
    - if `{{isGuardrail}}`
      - “Trigger rule”
      - “Production writes need your approval”
      - “Will run”
      - pre “psql "$PROD_DATABASE_URL" -f migrations/0312_orders_idx.sql”
      - “On cloud-1 · lock under 2 s expected · passed on staging”
    - if `{{isDelivery}}`
      - ul
        - each `{{summary}}` as `m`
          - li “{{m}}”
      - section aria-label=“Acceptance criteria”
        - h4
          - “Acceptance criteria”
          - “2 / 3 verified”
        - each `{{criteria}}` as `c`
          - if `{{c.pass}}`
            - svg role=“img” aria-label=“Met”
          - if `{{c.open}}`
            - svg role=“img” aria-label=“Unverified”
          - “{{c.text}}”
          - “{{c.note}}”
      - section aria-label=“Checks”
        - each `{{checks}}` as `k` “{{k}}”
      - section aria-label=“QA screenshots and recordings”
        - each `{{shots}}` as `q`
          - button aria-label=“{{q.label}}” type=“button”
            - if `{{q.video}}`
              - svg
            - “{{q.label}}”
      - section aria-label=“Live preview”
        - if `{{previewReady}}`
          - svg
          - “Live preview · pay-41”
          - “End-to-end encrypted, opens only on your trusted devices”
          - button type=“button” “Open preview”
        - if `{{previewUnavailable}}`
          - svg
          - “Not previewable”
          - “This change only touches build scripts; no runnable web service”
        - if `{{previewAsleep}}`
          - svg
          - “Preview asleep”
          - “Cloud environment idle for 30 min; wakes in about 5 s”
          - button type=“button” “Wake and preview”
      - section aria-label=“Changes”
        - h4
          - “Changes”
          - “6 files”
        - each `{{changes}}` as `f`
          - a → MainChanges
            - “{{f.path}}”
            - “+{{f.add}}”
            - “−{{f.del}}”
        - a → MainChanges “3 more files”
    - if `{{isFailed}}`
      - p
        - “Build fails in SSR with”
        - code “ERR_REQUIRE_ESM”
        - “, from vite-plugin-pwa 0.19.”
      - section aria-label=“Tried so far”
        - h4 “Tried so far”
        - each `{{tried}}` as `t` “{{t}}”
      - a
        - svg
        - “runs/44/build.log · line 218”
    - if `{{isSetting}}`
      - if `{{isRepo}}`
        - p “Bind a repo first; branches and PRs are opened only here. Recommended: the repo of the current Space.”
        - svg
        - “zio-314/sigo”
        - “Current Space · MacBook Pro”
        - button type=“button” “Change…”
      - if `{{isConnect}}`
        - p “Issues → PRs need to know where to pick up work. Connect one now; add more in chat anytime.”
        - each `{{services}}` as `v`
          - “{{v.letter}}”
          - “{{v.name}}”
          - “{{v.note}}”
          - if `{{v.connected}}`
            - svg
            - “Connected”
          - if `{{v.canConnect}}`
            - button type=“button” “Connect”
    - footer
      - button type=“button”
        - svg
        - “Reply”
      - each `{{actions}}` as `b`
        - button type=“button”
          - “{{b.label}}”
          - if `{{b.hasKbd}}`
            - kbd “⌘⏎”

## Copy

### Template

- “+142”
- “−38”
- “Open terminal”
- “Chrome also fails intermittently on repro. Fix only Safari this time, or both?”
- “Quick options”
- “Trigger rule”
- “Production writes need your approval”
- “Will run”
- “psql "$PROD_DATABASE_URL" -f migrations/0312_orders_idx.sql”
- “On cloud-1 · lock under 2 s expected · passed on staging”
- “Acceptance criteria”
- “2 / 3 verified”
- “Met”
- “Unverified”
- “Checks”
- “QA screenshots and recordings”
- “Live preview”
- “Live preview · pay-41”
- “End-to-end encrypted, opens only on your trusted devices”
- “Open preview”
- “Not previewable”
- “This change only touches build scripts; no runnable web service”
- “Preview asleep”
- “Cloud environment idle for 30 min; wakes in about 5 s”
- “Wake and preview”
- “Changes”
- “6 files”
- “+{{f.add}}”
- “−{{f.del}}”
- “3 more files”
- “Build fails in SSR with”
- “ERR_REQUIRE_ESM”
- “, from vite-plugin-pwa 0.19.”
- “Tried so far”
- “runs/44/build.log · line 218”
- “Bind a repo first; branches and PRs are opened only here. Recommended: the repo of the current Space.”
- “zio-314/sigo”
- “Current Space · MacBook Pro”
- “Change…”
- “Issues → PRs need to know where to pick up work. Connect one now; add more in chat anytime.”
- “Connected”
- “Connect”
- “Reply”
- “⌘⏎”

### Script (default data and state-switched copy)

- “Meta+Enter”
- “Open terminal”
- “Decline with note…”
- “Approve”
- “Request changes…”
- “Approve merge”
- “Cancel task”
- “Try another approach…”
- “Later”
- “Done”
- “Bind”
- “Question”
- “Safari pay button unresponsive to clicks”
- “waiting 3 min”
- “Guardrail · needs approval”
- “Add index to orders table”
- “waiting 1 min”
- “To review”
- “18m elapsed”
- “Failed”
- “Upgrade vite to 7.2”
- “Stopped after 2 retries”
- “Setting”
- “Connect services”
- “Bind repo”
- “You replied: fix Safari only, Chrome in a separate task”
- “You approved migration 0312”
- “You approved the merge · PR #10812 merged to main”
- “You cancelled the task”
- “Connected GitHub Issues”
- “Bound zio-314/sigo”
- “Replied on iPhone: fix Safari only”
- “Approved migration 0312 on iPhone”
- “Approved the merge on iPhone”
- “Cancelled the task in Inbox”
- “Connected GitHub Issues on iPhone”
- “Bound zio-314/sigo on iPhone”
- “Stale request · task #41 was cancelled by you”
- “Stale request · migration 0312 was run manually by someone else”
- “Stale request · new commits since, awaiting next delivery”
- “Stale request · Iris changed dependency versions; task resumed”
- “Stale request · already changed in Bot settings”
- “G”
- “GitHub Issues”
- “Issues assigned to this Bot are picked up automatically”
- “L”
- “Linear”
- “Tasks with the bot label are picked up automatically”
- “Stale request”
- “Fix Safari only, Chrome in a separate task”
- “Fix both together”
- “Hold off until I check the logs”
- “Trigger on pointerup instead of click, bypassing the Safari click delay”
- “Make the pay button keyboard-reachable (Enter / Space)”
- “Add two e2e tests: one for Safari, one for Chrome”
- “Safari 17: pay window opens within 300 ms of click”
- “Chrome and Firefox behavior unchanged”
- “VoiceOver reads the button state”
- “needs your check”
- “Unit tests 412 passed”
- “e2e 18 passed”
- “CI passed”
- “Safari · pay page”
- “Chrome · pay page”
- “Recording 0:42”
- “Retried 2 times, same error”
- “Cleared node_modules and reinstalled, same error”
- “Pinned the plugin to 0.20-beta; type check fails”
