<!-- Generated, do not edit by hand: after changing the board or the manifest, run pnpm design:generate -->

# Desktop · First launch (DeskCoreMissing)

- Source: [DeskCoreMissing.dc.html](../DeskCoreMissing.dc.html)
- Source hash: `sha256:3a385418d0c674b4`
- Page title: Sigo · Desktop first run
- Group: Desktop / Web
- Preview size: 1440 × 900
- Theme: dark / light

## State table

Board attributes (`data-props` in the canvas attribute editor):

| Attribute | Type | Values | Default |
| --- | --- | --- | --- |
| `theme` | enum | dark / light | "dark" |

Manifest records (`docs/design/manifest.json`):

| State | Platform | Implementation | Deviations |
| --- | --- | --- | --- |
| — | desktop | implemented | 5 |

State screenshots (run `pnpm design:render DeskCoreMissing` into `docs/design/export/DeskCoreMissing/`, 2×, not committed):

| State | Theme | File |
| --- | --- | --- |
| default | dark | `DeskCoreMissing/default.dark.png` |
| default | light | `DeskCoreMissing/default.light.png` |

## Shared components

Does not reference shared components.

## Token

`--accent`, `--elevation-rest`, `--fg`, `--fg-muted`, `--fg-on-accent`, `--fg-subtle`, `--fill-regular`, `--font-sans`, `--line`, `--line-hair`, `--radius-capsule`, `--radius-card`, `--radius-panel`, `--status-done`, `--surface-card`, `--surface-ground`

## Structure

Only semantic elements, control flow (if / each) and component references are kept; pure layout div and span are omitted, and icons only record svg.

- main
  - svg
  - h1 “Welcome to Sigo”
  - p “View terminals on this computer, and pick up from your phone when you leave.”
  - ol
    - li
      - svg
      - “Connected to local herdr-core”
      - “Default core”
      - “hc 0.1.21 · 12 terminals”
      - a “Change”
    - li
      - “2”
      - “Sign in to use it on your phone too”
      - “After signing in, this computer appears on all your devices. No open ports or VPN setup needed.”
      - button type=“button”
        - svg
        - “Continue with GitHub”
      - button type=“button”
        - svg
        - “Continue with Google”
      - svg
      - “Terminal content is end-to-end encrypted; the Relay only forwards ciphertext.”
  - a → MainCards “Not now, use on this computer only”
  - “Server · Official”
  - a “Change”

## Copy

### Template

- “Welcome to Sigo”
- “View terminals on this computer, and pick up from your phone when you leave.”
- “Connected to local herdr-core”
- “Default core”
- “hc 0.1.21 · 12 terminals”
- “Change”
- “2”
- “Sign in to use it on your phone too”
- “After signing in, this computer appears on all your devices. No open ports or VPN setup needed.”
- “Continue with GitHub”
- “Continue with Google”
- “Terminal content is end-to-end encrypted; the Relay only forwards ciphertext.”
- “Not now, use on this computer only”
- “Server · Official”

### Script (default data and state-switched copy)

The script has no copy.
