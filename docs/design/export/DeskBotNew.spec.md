<!-- Generated, do not edit by hand: after changing the board or the manifest, run pnpm design:generate -->

# Desktop · New Bot (DeskBotNew)

- Source: [DeskBotNew.dc.html](../DeskBotNew.dc.html)
- Source hash: `sha256:ad6217d8cdf6ad41`
- Page title: Desktop · New Bot
- Group: Desktop / Web
- Preview size: 1440 × 900
- Theme: dark / light

## State table

Board attributes (`data-props` in the canvas attribute editor):

| Attribute | Type | Values | Default |
| --- | --- | --- | --- |
| `theme` | enum | dark / light | "dark" |
| `platform` | enum | desktop / web | "desktop" |
| `step` | enum | dialog / firstMessage | "dialog" |
| `env` | enum | local / cloudTrial / cloudExhausted | "local" |

Manifest records (`docs/design/manifest.json`):

| State | Platform | Implementation | Deviations |
| --- | --- | --- | --- |
| platform=desktop, step=dialog, env=local / cloudTrial / cloudExhausted | desktop | not-started | 0 |
| platform=desktop, step=firstMessage, env=local / cloudTrial | desktop | not-started | 0 |
| platform=web, step=dialog, env=local | web | not-started | 0 |

State screenshots (run `pnpm design:render DeskBotNew` into `docs/design/export/DeskBotNew/`, 2×, not committed):

| State | Theme | File |
| --- | --- | --- |
| platform=desktop, step=dialog, env=local | dark | `DeskBotNew/platform-desktop__step-dialog__env-local.dark.png` |
| platform=desktop, step=dialog, env=local | light | `DeskBotNew/platform-desktop__step-dialog__env-local.light.png` |
| platform=desktop, step=dialog, env=cloudTrial | dark | `DeskBotNew/platform-desktop__step-dialog__env-cloudTrial.dark.png` |
| platform=desktop, step=dialog, env=cloudTrial | light | `DeskBotNew/platform-desktop__step-dialog__env-cloudTrial.light.png` |
| platform=desktop, step=dialog, env=cloudExhausted | dark | `DeskBotNew/platform-desktop__step-dialog__env-cloudExhausted.dark.png` |
| platform=desktop, step=dialog, env=cloudExhausted | light | `DeskBotNew/platform-desktop__step-dialog__env-cloudExhausted.light.png` |
| platform=desktop, step=firstMessage, env=local | dark | `DeskBotNew/platform-desktop__step-firstMessage__env-local.dark.png` |
| platform=desktop, step=firstMessage, env=local | light | `DeskBotNew/platform-desktop__step-firstMessage__env-local.light.png` |
| platform=desktop, step=firstMessage, env=cloudTrial | dark | `DeskBotNew/platform-desktop__step-firstMessage__env-cloudTrial.dark.png` |
| platform=desktop, step=firstMessage, env=cloudTrial | light | `DeskBotNew/platform-desktop__step-firstMessage__env-cloudTrial.light.png` |
| platform=web, step=dialog, env=local | dark | `DeskBotNew/platform-web__step-dialog__env-local.dark.png` |
| platform=web, step=dialog, env=local | light | `DeskBotNew/platform-web__step-dialog__env-local.light.png` |

## Shared components

- **DeskShell** (theme={{theme}}, platform={{platform}}, bots=populated, plan={{plan}}, bot-add={{botAdd}}, bot-selected={{botSelected}}, offline-machine={{offlineMachine}}, offline-for={{offlineFor}})
- **BotDecisionCard** (theme={{theme}}, platform=desk, kind=setting, state=open, item=repo)
- **BotDecisionCard** (theme={{theme}}, platform=desk, kind=setting, state=open, item=connect)

## Token

`--accent`, `--accent-dim`, `--elevation-modal`, `--elevation-rest`, `--fg`, `--fg-bot-5`, `--fg-muted`, `--fg-on-accent`, `--fg-on-accent-dim`, `--fg-on-primary`, `--fg-subtle`, `--fill-primary`, `--fill-regular`, `--fill-scrim`, `--fill-selected`, `--font-sans`, `--line-hair`, `--radius-bubble`, `--radius-capsule`, `--radius-card`, `--radius-panel`, `--surface-canvas`, `--surface-card`, `--surface-float`, `--surface-ground`

## Structure

Only semantic elements, control flow (if / each) and component references are kept; pure layout div and span are omitted, and icons only record svg.

- component **DeskShell**
- if `{{isDialog}}`
  - section role=“dialog” aria-modal=“true”
    - header
      - h2 “New Bot”
      - button aria-label=“Close” type=“button”
        - svg
    - div role=“radiogroup” aria-label=“Templates”
      - each `{{templates}}` as `t`
        - button role=“radio” aria-checked=“{{t.on}}” type=“button” “{{t.label}}”
    - svg
    - button aria-label=“Change avatar” type=“button” title=“Change avatar”
      - svg
    - label
      - “Name”
      - input
    - label
      - “What it does”
      - “· optional”
      - textarea “Takes issues assigned to it in Linear and GitHub, fixes them on a branch, and opens a PR with evidence.”
    - “Runs on”
    - div role=“radiogroup” aria-label=“Runs on”
      - each `{{envs}}` as `e`
        - button role=“radio” aria-checked=“{{e.on}}” type=“button”
          - if `{{e.isLocal}}`
            - svg
          - if `{{e.isCloud}}`
            - svg
          - “{{e.name}}”
          - if `{{e.hasUpgrade}}`
            - a → DeskSettingsNav “Upgrade to Pro”
          - “{{e.desc}}”
          - “{{e.note}}”
    - “Agent”
    - “Claude Code”
    - “Detected locally · uses your own subscription”
    - button aria-expanded=“false” type=“button” “Change”
    - footer
      - a
        - svg
        - “Import SOUL.md, MEMORY.md, AGENTS.md from files”
      - button type=“button” “Cancel”
      - button type=“button”
        - “Create”
        - kbd “⌘⏎”
- if `{{isFirst}}`
  - main aria-label=“Nova session”
    - header
      - button aria-expanded=“false” type=“button”
        - svg
        - “Nova”
        - “{{pillNote}}”
        - svg
    - div role=“separator” aria-label=“New” “{{createdNote}}”
    - p “I am Nova. I turn issues into PRs with evidence. Two things to set up before we start, one click each:”
    - component **BotDecisionCard**
    - component **BotDecisionCard**
    - p
      - svg
      - “Three guardrails are on by default: merging to main needs your approval, stop at login or 2FA, and a single task session lasts at most 2 hours.”
      - a “View”
    - p “Once both are set, I will pick a small issue as a trial and show you the result.”
    - button aria-label=“Add attachment” type=“button”
      - svg
    - label
      - “Message Nova”
      - textarea placeholder=“Or just say: only take issues with the bug label”
    - button aria-label=“Hold to talk” type=“button”
      - svg
    - button aria-label=“Send” type=“button”
      - svg

## Copy

### Template

- “New Bot”
- “Close”
- “Templates”
- “Change avatar”
- “Name”
- “What it does”
- “· optional”
- “Takes issues assigned to it in Linear and GitHub, fixes them on a branch, and opens a PR with evidence.”
- “Runs on”
- “Upgrade to Pro”
- “Agent”
- “Claude Code”
- “Detected locally · uses your own subscription”
- “Change”
- “Import SOUL.md, MEMORY.md, AGENTS.md from files”
- “Cancel”
- “Create”
- “⌘⏎”
- “Nova session”
- “Nova”
- “New”
- “I am Nova. I turn issues into PRs with evidence. Two things to set up before we start, one click each:”
- “Three guardrails are on by default: merging to main needs your approval, stop at login or 2FA, and a single task session lasts at most 2 hours.”
- “View”
- “Once both are set, I will pick a small issue as a trial and show you the result.”
- “Add attachment”
- “Message Nova”
- “Or just say: only take issues with the bug label”
- “Hold to talk”
- “Send”

### Script (default data and state-switched copy)

- “M”
- “Local”
- “Pauses when the computer sleeps or goes offline; resumes when it returns”
- “MacBook Pro offline · free forever”
- “MacBook Pro online · free forever”
- “Cloud environment”
- “Runs 24/7, keeps working with the computer closed”
- “Free trial used up”
- “Free trial: 4 h 12 min left · created automatically on first pick”
- “Nova”
- “Two things left before starting”
- “just now”
- “MacBook Pro”
- “offline 2 h”
- “Issue → PR”
- “Sentry firefight”
- “PR review”
- “Blank”
- “Just created · running on cloud environment cloud-1”
- “Just created · running on MacBook Pro”
