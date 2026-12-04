<!-- Generated, do not edit by hand: after changing the board or the manifest, run pnpm design:generate -->

# Web · My computers (WebEnvironments)

- Source: [WebEnvironments.dc.html](../WebEnvironments.dc.html)
- Source hash: `sha256:9308870378fcc9a0`
- Page title: Sigo environments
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
| — | web | implemented | 1 |

State screenshots (run `pnpm design:render WebEnvironments` into `docs/design/export/WebEnvironments/`, 2×, not committed):

| State | Theme | File |
| --- | --- | --- |
| default | dark | `WebEnvironments/default.dark.png` |
| default | light | `WebEnvironments/default.light.png` |

## Shared components

Does not reference shared components.

## Token

`--elevation-rest`, `--fg`, `--fg-muted`, `--fg-subtle`, `--fill-regular`, `--font-mono`, `--font-sans`, `--line-hair`, `--radius-capsule`, `--radius-card`, `--radius-tile`, `--status-attention`, `--status-attention-dim`, `--status-done`, `--surface-card`, `--surface-ground`

## Structure

Only semantic elements, control flow (if / each) and component references are kept; pure layout div and span are omitted, and icons only record svg.

- header
  - svg
  - “Sigo”
  - “A”
  - “alex-chen”
  - button type=“button” “Sign out”
- main
  - h1 “My machines”
  - p “Connected through the Relay. Content is end-to-end encrypted; the Relay cannot see terminal text.”
  - a “Add machine”
  - each `{{envs}}` as `e`
    - a
      - svg
      - “{{e.name}}”
      - “{{e.status}}”
      - “{{e.meta}}”
      - if `{{e.hasNeeds}}` “{{e.needs}}”
      - “{{e.action}}”
  - p
    - “Install Sigo on a machine and sign in as alex-chen; it will appear here automatically. On servers without a GUI, run”
    - code “sigo login”
    - “.”

## Copy

### Template

- “Sigo”
- “A”
- “alex-chen”
- “Sign out”
- “My machines”
- “Connected through the Relay. Content is end-to-end encrypted; the Relay cannot see terminal text.”
- “Add machine”
- “Install Sigo on a machine and sign in as alex-chen; it will appear here automatically. On servers without a GUI, run”
- “sigo login”
- “.”

### Script (default data and state-switched copy)

- “MacBook Pro”
- “Online · 42 ms”
- “Open →”
- “Online · 118 ms”
- “Offline 3 days”
- “Machine off or Sigo not running · last online Nov 21”
- “Awaiting approval”
- “This machine has new-device approval on · verify code K7QM-2XFD on the machine”
