<!-- Generated, do not edit by hand: after changing the board or the manifest, run pnpm design:generate -->

# Desktop · Account and devices (DeskDevices)

- Source: [DeskDevices.dc.html](../DeskDevices.dc.html)
- Source hash: `sha256:eb82c857f73e2d70`
- Page title: Sigo · Account and devices
- Group: Desktop / Web
- Preview size: 1440 × 900
- Theme: dark / light

## State table

Board attributes (`data-props` in the canvas attribute editor):

| Attribute | Type | Values | Default |
| --- | --- | --- | --- |
| `theme` | enum | dark / light | "dark" |
| `platform` | enum | desktop / web | "desktop" |
| `requireApproval` | boolean | true / false | false |

Manifest records (`docs/design/manifest.json`):

| State | Platform | Implementation | Deviations |
| --- | --- | --- | --- |
| platform=desktop, requireApproval=true | desktop | implemented | 3 |
| platform=desktop, requireApproval=false | desktop | implemented | 3 |
| platform=web, requireApproval=true | web | implemented | 2 |
| platform=web, requireApproval=false | web | implemented | 2 |

State screenshots (run `pnpm design:render DeskDevices` into `docs/design/export/DeskDevices/`, 2×, not committed):

| State | Theme | File |
| --- | --- | --- |
| platform=desktop, requireApproval=true | dark | `DeskDevices/platform-desktop__requireApproval-true.dark.png` |
| platform=desktop, requireApproval=true | light | `DeskDevices/platform-desktop__requireApproval-true.light.png` |
| platform=desktop, requireApproval=false | dark | `DeskDevices/platform-desktop__requireApproval-false.dark.png` |
| platform=desktop, requireApproval=false | light | `DeskDevices/platform-desktop__requireApproval-false.light.png` |
| platform=web, requireApproval=true | dark | `DeskDevices/platform-web__requireApproval-true.dark.png` |
| platform=web, requireApproval=true | light | `DeskDevices/platform-web__requireApproval-true.light.png` |
| platform=web, requireApproval=false | dark | `DeskDevices/platform-web__requireApproval-false.dark.png` |
| platform=web, requireApproval=false | light | `DeskDevices/platform-web__requireApproval-false.light.png` |

## Shared components

- **DeskShell** (theme={{theme}})
- **DeskSettingsNav** (theme={{theme}}, page=account, platform={{platform}})

## Token

`--accent`, `--elevation-modal`, `--elevation-rest`, `--fg`, `--fg-muted`, `--fg-on-accent`, `--fg-subtle`, `--fill-regular`, `--fill-scrim`, `--fill-strong`, `--fill-switch-off`, `--fill-switch-on`, `--fill-switch-thumb`, `--font-mono`, `--font-sans`, `--line-hair`, `--radius-capsule`, `--radius-card`, `--radius-panel`, `--radius-tile`, `--status-attention`, `--status-attention-dim`, `--status-done`, `--surface-card`, `--surface-card-dim`, `--surface-ground`

## Structure

Only semantic elements, control flow (if / each) and component references are kept; pure layout div and span are omitted, and icons only record svg.

- component **DeskShell**
- section role=“dialog” aria-label=“Settings” aria-modal=“true”
  - aside
    - h2 “Settings”
    - component **DeskSettingsNav**
  - header
    - h3 “Account and devices”
    - button aria-label=“Close settings” type=“button”
      - svg
  - main
    - section aria-label=“Account”
      - “A”
      - “alex-chen”
      - “GitHub sign-in · official server · end-to-end encrypted”
      - button type=“button” “Sign out”
    - section
      - h2 “My computers”
      - “3 / 3 computers · phones and browsers don’t use up a slot”
      - each `{{machines}}` as `m`
        - “{{m.name}}”
        - if `{{m.isSelf}}` “This computer”
        - “{{m.meta}}”
        - “{{m.status}}”
      - p
        - “Install Sigo on another computer and sign in to the same account, and it appears here automatically. Servers without a GUI run”
        - code “sigo login”
        - “.”
    - section
      - h2 “Devices that can access this computer”
      - a → DeskAddPhone
        - svg
        - “Add phone”
      - if `{{showNewBanner}}`
        - div role=“status”
          - svg
          - “Pixel 8 just connected to this computer through your account.”
          - button type=“button” “That’s me”
          - button type=“button” “Not me, revoke”
      - if `{{showRequest}}`
        - div role=“status”
          - svg
          - “Pixel 8 requests access”
          - “Check the verification code on the phone”
          - “K7QM-2XFD”
          - “· expires in 9 min”
          - button type=“button” “Deny”
          - button type=“button” “Approve”
      - each `{{devices}}` as `d`
        - if `{{d.isPhone}}`
          - svg
        - if `{{d.isBrowser}}`
          - svg
        - “{{d.name}}”
        - “{{d.meta}}”
        - “{{d.activity}}”
        - button type=“button” “Revoke”
      - “New-device approval”
      - “When off, devices signed in to your account can connect directly. When on, even if your account is compromised, new devices must check a short code here before they can get in.”
      - button role=“switch” aria-label=“New-device approval” aria-checked=“{{approvalOn}}” type=“button”

## Copy

### Template

- “Settings”
- “Account and devices”
- “Close settings”
- “Account”
- “A”
- “alex-chen”
- “GitHub sign-in · official server · end-to-end encrypted”
- “Sign out”
- “My computers”
- “3 / 3 computers · phones and browsers don’t use up a slot”
- “This computer”
- “Install Sigo on another computer and sign in to the same account, and it appears here automatically. Servers without a GUI run”
- “sigo login”
- “.”
- “Devices that can access this computer”
- “Add phone”
- “Pixel 8 just connected to this computer through your account.”
- “That’s me”
- “Not me, revoke”
- “Pixel 8 requests access”
- “Check the verification code on the phone”
- “K7QM-2XFD”
- “· expires in 9 min”
- “Deny”
- “Approve”
- “Revoke”
- “New-device approval”
- “When off, devices signed in to your account can connect directly. When on, even if your account is compromised, new devices must check a short code here before they can get in.”

### Script (default data and state-switched copy)

- “MacBook Pro”
- “Online”
- “CLI sign-in · 1 core · 3 terminals”
- “Last online Nov 21”
- “Offline for 3 days”
- “iPhone 17 Pro”
- “QR code added · Nov 2”
- “Observing dev:web”
- “Pixel 8”
- “Account sign-in · just now”
- “Chrome · work computer”
- “Account sign-in · Oct 28”
