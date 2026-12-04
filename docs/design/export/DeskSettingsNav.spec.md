<!-- Generated, do not edit by hand: after changing the board or the manifest, run pnpm design:generate -->

# Component · DeskSettingsNav settings nav (DeskSettingsNav)

- Source: [DeskSettingsNav.dc.html](../DeskSettingsNav.dc.html)
- Source hash: `sha256:645b35f604bb9197`
- Page title: Component · Settings nav
- Group: Shared components
- Preview size: 208 × 200
- Theme: dark / light

## State table

Board attributes (`data-props` in the canvas attribute editor):

| Attribute | Type | Values | Default |
| --- | --- | --- | --- |
| `theme` | enum | dark / light | "dark" |
| `page` | enum | general / appearance / account / plan | "appearance" |
| `platform` | enum | desktop / web | "desktop" |

Manifest records (`docs/design/manifest.json`):

| State | Platform | Implementation | Deviations |
| --- | --- | --- | --- |
| page=general / appearance / account, platform=desktop | desktop | implemented | 5 |
| page=appearance / account, platform=web | web | implemented | 5 |
| page=plan, platform=desktop / web | desktop | not-started | 0 |

State screenshots (run `pnpm design:render DeskSettingsNav` into `docs/design/export/DeskSettingsNav/`, 2×, not committed):

| State | Theme | File |
| --- | --- | --- |
| page=general, platform=desktop | dark | `DeskSettingsNav/page-general__platform-desktop.dark.png` |
| page=general, platform=desktop | light | `DeskSettingsNav/page-general__platform-desktop.light.png` |
| page=appearance, platform=desktop | dark | `DeskSettingsNav/page-appearance__platform-desktop.dark.png` |
| page=appearance, platform=desktop | light | `DeskSettingsNav/page-appearance__platform-desktop.light.png` |
| page=account, platform=desktop | dark | `DeskSettingsNav/page-account__platform-desktop.dark.png` |
| page=account, platform=desktop | light | `DeskSettingsNav/page-account__platform-desktop.light.png` |
| page=appearance, platform=web | dark | `DeskSettingsNav/page-appearance__platform-web.dark.png` |
| page=appearance, platform=web | light | `DeskSettingsNav/page-appearance__platform-web.light.png` |
| page=account, platform=web | dark | `DeskSettingsNav/page-account__platform-web.dark.png` |
| page=account, platform=web | light | `DeskSettingsNav/page-account__platform-web.light.png` |
| page=plan, platform=desktop | dark | `DeskSettingsNav/page-plan__platform-desktop.dark.png` |
| page=plan, platform=desktop | light | `DeskSettingsNav/page-plan__platform-desktop.light.png` |
| page=plan, platform=web | dark | `DeskSettingsNav/page-plan__platform-web.dark.png` |
| page=plan, platform=web | light | `DeskSettingsNav/page-plan__platform-web.light.png` |

## Shared components

Does not reference shared components.

## Token

`--fg`, `--fg-muted`, `--fill-selected`, `--font-sans`, `--radius-row`, `--surface-card-dim`

## Structure

Only semantic elements, control flow (if / each) and component references are kept; pure layout div and span are omitted, and icons only record svg.

- nav aria-label=“Settings”
  - each `{{nav}}` as `n`
    - a aria-current=“{{n.current}}” “{{n.name}}”

## Copy

### Template

- “Settings”

### Script (default data and state-switched copy)

- “General”
- “Appearance”
- “Shortcuts”
- “Account and devices”
- “Plan and usage”
- “Notifications”
