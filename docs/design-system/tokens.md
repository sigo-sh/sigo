<!-- 生成产物，勿手改。由 packages/design-tokens/scripts/generate.ts 生成；改 packages/design-tokens/src 后运行 pnpm tokens:generate。手改会让 pnpm tokens:check 失败。 -->

# Sigo token 参考

语义 token 共 94 个，web、mobile、画板同名（CSS 变量 `--<token>`；web Tailwind 工具类 `bg-<token>` / `text-<token>` / `shadow-<档>`；mobile 调色板键为 camelCase）。web 档同时服务 desktop。

值列：`→ x` 引用同档的 token `x`；`—` 表示该档 absent（这个端没有这个槽，原因写在 `packages/design-tokens/src`）。命名规则见 `packages/design-tokens/src/semantic.ts` 头注释。DTCG 互通产物见 [tokens.dtcg.json](./tokens.dtcg.json)。

## 面 `surface-*`（14）

| token | web 深 | web 浅 | iOS 深 | iOS 浅 | Android 深 | Android 浅 | 用途 | 何时不用 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `surface-canvas` | `#0B0B0D` | `#FFFFFF` | `#000000` | `#FFFFFF` | `#121318` | `#FBF8FF` | Page canvas, the lowest surface. Web is near-black / white; iOS is pure black / white; Android is the M3 surface. | Not for text, borders or small fills; pick the surface of the layer you are on. |
| `surface-grouped` | — | — | `#000000` | `#F2F2F7` | → `surface-canvas` | → `surface-canvas` | Canvas behind inset grouped lists (iOS settings-style screens). Android falls back to background. | Not for text, borders or small fills; pick the surface of the layer you are on. |
| `surface-ground` | `#0A0A0C` | `#EDEDF0` | `#0A0A0C` | `#EDEDF0` | `#0A0A0C` | `#EDEDF0` | Window ground of the pane-card layout: sidebar, tab bar, status bar and the gaps between cards sit directly on it. | Not for text, borders or small fills; pick the surface of the layer you are on. |
| `surface-card` | `#1D1D23` | `#FFFFFF` | `#1C1C1E` | `#FFFFFF` | `#1E1F25` | `#EFEDF4` | Raised panels and grouped sections (web --surface, iOS card, Android surface-container). | Not for text, borders or small fills; pick the surface of the layer you are on. |
| `surface-card-dim` | `#16161B` | `#F6F6F8` | `#16161B` | `#F6F6F8` | `#16161B` | `#F6F6F8` | Unfocused pane card surface. Focus is the brighter card surface plus the lift shadow; content never dims. | Not for dimming content: focus never lowers content opacity. |
| `surface-card-plain` | — | — | `#1C1C1E` | `#F2F2F7` | → `surface-card` | → `surface-card` | Card on a plain (non-grouped) mobile page, e.g. the iOS Inbox handoff card (iOS secondarySystemBackground). Android falls back to card. | Not for text, borders or small fills; pick the surface of the layer you are on. |
| `surface-popover` | `#17171C` | `#FFFFFF` | — | — | — | — | Overlay surface: dropdown, select, popover, context menu, command palette. | Not for text, borders or small fills; pick the surface of the layer you are on. |
| `surface-modal` | `#1B1B20` | `#F1F1F3` | `#1C1C1E` | `#FFFFFF` | `#292A30` | `#E4E1EA` | Raised surface for dialogs and sheets (web --raised, iOS sheet, Android surface-container-high). | Not for text, borders or small fills; pick the surface of the layer you are on. |
| `surface-sidebar` | `#0F0F12` | `#F7F7F8` | `#111113` | `#F2F2F7` | — | — | Sidebar surface (desktop panel, iPad sidebar). | Not for text, borders or small fills; pick the surface of the layer you are on. |
| `surface-vibrancy` | `color-mix(in oklch, transparent, var(--surface-sidebar) 78%)` | `color-mix(in oklch, transparent, var(--surface-sidebar) 78%)` | — | — | — | — | Translucent material of floating panels (desktop sidebar, home panel): surface-sidebar at 78% under a CSS backdrop blur. macOS desktop lets native vibrancy show through instead (decision 0055). | Not for the main area or pane cards, which stay opaque (decision 0021); not for text-bearing overlays without a blur fallback. |
| `surface-glass` | — | — | `rgba(38,38,42,0.66)` | `rgba(250,250,252,0.78)` | — | — | Translucent fallback for floating bars below iOS 26 (iOS 26+ uses the native glassEffect). | Not for text, borders or small fills; pick the surface of the layer you are on. |
| `surface-terminal` | `#0B0B0D` | `#FCFCFD` | `#0B0B0D` | `#FCFCFD` | `#0B0B0D` | `#FCFCFD` | Terminal canvas. Follows the theme. | Not for text, borders or small fills; pick the surface of the layer you are on. |
| `surface-tooltip` | → `surface-popover` | `#18181B` | → `surface-modal` | → `surface-modal` | → `surface-modal` | → `surface-modal` | Tooltip surface: web dark follows surface-popover, web light is an inverted dark chip. | Not for text, borders or small fills; pick the surface of the layer you are on. |
| `surface-float` | → `surface-popover` | → `surface-popover` | → `surface-modal` | → `surface-modal` | → `surface-modal` | → `surface-modal` | Opaque surface for controls floating above content. Web aliases surface-popover. | Not for text, borders or small fills; pick the surface of the layer you are on. |

## 文字与图标 `fg` / `fg-*`（25）

| token | web 深 | web 浅 | iOS 深 | iOS 浅 | Android 深 | Android 浅 | 用途 | 何时不用 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `fg` | `#EDEDEF` | `#18181B` | `#FFFFFF` | `#000000` | `#E3E2E9` | `#1A1B21` | Primary text and icons on surface-canvas, surface-card, surface-popover and surface-modal. | Not for fills, borders or dividers. |
| `fg-on-card` | → `fg` | → `fg` | → `fg` | → `fg` | → `fg` | → `fg` | Text on surface-card. | Not on any fill other than card. |
| `fg-on-popover` | → `fg` | → `fg` | — | — | — | — | Text on surface-popover. | Not on any fill other than popover. |
| `fg-muted` | `#A1A1AA` | `#52525B` | `rgba(235,235,245,0.62)` | `rgba(60,60,67,0.72)` | `#C6C5D0` | `#46464F` | Secondary text: labels, column headers, timestamps. | Not for fills, borders or dividers. |
| `fg-subtle` | `#8B8B95` | `#5F5F69` | `rgba(235,235,245,0.48)` | `rgba(60,60,67,0.62)` | `#A09FAA` | `#5F5E69` | Tertiary text and idle status. Never for essential information. | Not for essential information or body text. |
| `fg-request` | — | — | → `fg` | → `fg` | → `fg-muted` | → `fg-muted` | Excerpt of a pending request in an Inbox row: primary text on iOS (IOSInbox), secondary on Android (AndroidInbox on-surface-variant). | Not for fills, borders or dividers. |
| `fg-on-primary` | `#0B0B0D` | `#FFFFFF` | → `fg-on-accent` | → `fg-on-accent` | → `fg-on-accent` | → `fg-on-accent` | Text on fill-primary. | Not on any fill other than primary. |
| `fg-on-accent` | `#0B0B0D` | `#FFFFFF` | `#0B0B0D` | `#FFFFFF` | `#232A8E` | `#FFFFFF` | Text and icons on an accent fill. | Not on any fill other than accent. |
| `fg-on-accent-dim` | → `accent` | → `accent` | → `accent` | → `accent` | `#DFE0FF` | `#00105C` | Icons and text on an accent-dim fill: the selected Android navigation icon (M3 on-secondary-container). Web and iOS follow the accent. | Not on any fill other than accent-dim. |
| `fg-on-danger` | `#0B0B0D` | `#FFFFFF` | `#FFFFFF` | `#FFFFFF` | `#690005` | `#FFFFFF` | Text on a danger fill. | Not on any fill other than danger. |
| `fg-diff-added` | → `status-done` | → `status-done` | → `status-done` | → `status-done` | → `status-done` | → `status-done` | Added lines and the +N count in the read-only changes view (decision 0038). Follows the done green, but means 新增行, not 已完成. | Not for fills, borders or dividers. |
| `fg-diff-removed` | → `danger` | → `danger` | → `danger` | → `danger` | → `danger` | → `danger` | Removed lines and the −N count in the read-only changes view. Follows danger, but a removed line is not an error. | Not for fills, borders or dividers. |
| `fg-terminal` | `#D4D4D9` | `#27272A` | `#D4D4D9` | `#27272A` | `#D4D4D9` | `#27272A` | Terminal default text. | Not for fills, borders or dividers. |
| `fg-terminal-dim` | `#8A8A93` | `#6B6B75` | `#8A8A93` | `#6B6B75` | `#8A8A93` | `#6B6B75` | Terminal dim text (prompts, faint output). | Not for fills, borders or dividers. |
| `fg-on-tile-1` | `#86D9AD` | `#166534` | `#7EE29A` | `#1B6B2F` | `#9EE6B3` | `#0F4A22` | Space initial letter on tile-1. | Not on any fill other than tile-1. |
| `fg-on-tile-2` | `#7DD8E8` | `#155E75` | `#9CE3FF` | `#00606F` | `#9EEFFD` | `#00363F` | Space initial letter on tile-2. | Not on any fill other than tile-2. |
| `fg-on-tile-3` | `#F0A6C6` | `#9D174D` | `#FF8FA6` | `#A0003A` | `#FFB0CB` | `#5B1134` | Space initial letter on tile-3. | Not on any fill other than tile-3. |
| `fg-on-tile-4` | `#F5C27D` | `#92400E` | `#FFC66B` | `#9A3412` | `#FFCF8A` | `#5A3500` | Space initial letter on tile-4. | Not on any fill other than tile-4. |
| `fg-bot-1` | `#B39DFF` | `#6D4ED8` | `#B39DFF` | `#6D4ED8` | `#B39DFF` | `#6D4ED8` | Bot avatar halftone dots, violet accent (decision 0052). | Not for agent or task status, links or selection; only the dots of a Bot avatar. |
| `fg-bot-2` | `#4FD1C5` | `#0F766E` | `#4FD1C5` | `#0F766E` | `#4FD1C5` | `#0F766E` | Bot avatar halftone dots, teal accent (decision 0052). | Not for agent or task status, links or selection; only the dots of a Bot avatar. |
| `fg-bot-3` | `#F472B6` | `#BE185D` | `#F472B6` | `#BE185D` | `#F472B6` | `#BE185D` | Bot avatar halftone dots, rose accent (decision 0052). | Not for agent or task status, links or selection; only the dots of a Bot avatar. |
| `fg-bot-4` | `#B5C46A` | `#5B6B1A` | `#B5C46A` | `#5B6B1A` | `#B5C46A` | `#5B6B1A` | Bot avatar halftone dots, olive accent (decision 0052). | Not for agent or task status, links or selection; only the dots of a Bot avatar. |
| `fg-bot-5` | `#AEB6C4` | `#4B5563` | `#AEB6C4` | `#4B5563` | `#AEB6C4` | `#4B5563` | Bot avatar halftone dots, slate accent (decision 0052). | Not for agent or task status, links or selection; only the dots of a Bot avatar. |
| `fg-on-tooltip` | → `fg-on-popover` | `#FAFAFA` | → `fg` | → `fg` | → `fg` | → `fg` | Text on tooltip. | Not on any fill other than tooltip. |
| `fg-disabled` | → `fg-muted` | → `fg-muted` | → `fg-muted` | → `fg-muted` | → `fg-muted` | → `fg-muted` | Label of a disabled control whose fill is fill-regular: only the fill dims, never the text. | Not for fills, borders or dividers. |

## 线 `line` / `line-*`（12）

| token | web 深 | web 浅 | iOS 深 | iOS 浅 | Android 深 | Android 浅 | 用途 | 何时不用 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `line-hair` | `rgba(255,255,255,0.07)` | `rgba(0,0,0,0.07)` | `rgba(84,84,88,0.55)` | `rgba(60,60,67,0.22)` | `#46464F` | `#C6C5D0` | Hairline divider that reads on any surface (iOS separator, Android outline-variant). | Not for text or area fills. |
| `line` | `rgba(255,255,255,0.11)` | `rgba(0,0,0,0.1)` | `rgba(84,84,88,0.55)` | `rgba(60,60,67,0.22)` | `#46464F` | `#C6C5D0` | Control and container borders. | Not for text or area fills. |
| `line-input` | → `line` | → `line` | → `line` | → `line` | → `line` | → `line` | Generic input border. | Not for text or area fills. |
| `line-focus` | → `accent` | → `accent` | → `accent` | → `accent` | → `accent` | → `accent` | Focus ring. Follows the accent. | Not for text or area fills. |
| `line-glass` | — | — | `rgba(255,255,255,0.16)` | `rgba(0,0,0,0.08)` | — | — | Outer hairline of a glass surface. | Not for text or area fills. |
| `line-glass-highlight` | — | — | `rgba(255,255,255,0.08)` | `rgba(255,255,255,0.9)` | — | — | Top inner highlight of a glass surface. | Not for text or area fills. |
| `line-well` | `color-mix(in oklch, transparent, var(--fg) 11%)` | `color-mix(in oklch, transparent, var(--fg) 11%)` | `color-mix(in oklch, transparent, var(--fg) 11%)` | `color-mix(in oklch, transparent, var(--fg) 11%)` | `color-mix(in oklch, transparent, var(--fg) 11%)` | `color-mix(in oklch, transparent, var(--fg) 11%)` | Input-well border at rest: foreground at 11% alpha. | Not for text or area fills. |
| `line-well-focus` | `color-mix(in oklch, transparent, var(--fg) 26%)` | `color-mix(in oklch, transparent, var(--fg) 26%)` | `color-mix(in oklch, transparent, var(--fg) 26%)` | `color-mix(in oklch, transparent, var(--fg) 26%)` | `color-mix(in oklch, transparent, var(--fg) 26%)` | `color-mix(in oklch, transparent, var(--fg) 26%)` | Input-well border while focused: foreground at 26% alpha. | Not for text or area fills. |
| `line-control` | `color-mix(in oklch, transparent, var(--fg) 32%)` | `color-mix(in oklch, transparent, var(--fg) 30%)` | `color-mix(in oklch, transparent, var(--fg) 32%)` | `color-mix(in oklch, transparent, var(--fg) 30%)` | `color-mix(in oklch, transparent, var(--fg) 32%)` | `color-mix(in oklch, transparent, var(--fg) 30%)` | Unchecked checkbox and radio ring drawn on a transparent fill. | Not for text or area fills. |
| `line-card` | `rgba(0,0,0,0)` | → `line` | `rgba(255,255,255,0.08)` | → `line` | → `line` | → `line` | Outer 1px edge of a page-level card (ring, not border, so it takes no layout). Transparent on web dark. | Not for text or area fills. |
| `line-overlay` | `color-mix(in oklch, transparent, var(--fg) 9%)` | → `line` | `color-mix(in oklch, transparent, var(--fg) 9%)` | `color-mix(in oklch, transparent, var(--fg) 9%)` | `color-mix(in oklch, transparent, var(--fg) 9%)` | `color-mix(in oklch, transparent, var(--fg) 9%)` | Outer hairline of a floating surface, translucent over any backdrop. | Not for text or area fills. |
| `line-overlay-divider` | `color-mix(in oklch, var(--surface-popover), var(--fg) 18%)` | → `line` | `color-mix(in oklch, transparent, var(--fg) 14%)` | `color-mix(in oklch, transparent, var(--fg) 14%)` | `color-mix(in oklch, transparent, var(--fg) 14%)` | `color-mix(in oklch, transparent, var(--fg) 14%)` | Dividers inside an overlay. | Not for text or area fills. |

## 填充 `fill-*`（21）

| token | web 深 | web 浅 | iOS 深 | iOS 浅 | Android 深 | Android 浅 | 用途 | 何时不用 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `fill-selected` | `rgba(255,255,255,0.07)` | `rgba(0,0,0,0.06)` | `rgba(255,255,255,0.1)` | `rgba(0,0,0,0.06)` | — | — | Neutral selected-row fill (desktop, iPhone). The iPad sidebar selection uses accent-dim instead. | Not for the iPad sidebar selection (accent-dim) or for hover (fill-hover). |
| `fill-hover` | `rgba(255,255,255,0.04)` | `rgba(0,0,0,0.035)` | — | — | — | — | Pointer hover fill on rows and ghost controls. | Not for text or borders. |
| `fill-primary` | `#EDEDEF` | `#18181B` | → `accent` | → `accent` | → `accent` | → `accent` | Primary button fill. Web is the neutral high-contrast --btn; iOS and Android use the accent. | Not for text or borders. |
| `fill-primary-dim` | `color-mix(in oklch, transparent, var(--fill-primary) 14%)` | `color-mix(in oklch, transparent, var(--fill-primary) 12%)` | → `accent-dim` | → `accent-dim` | → `accent-dim` | → `accent-dim` | Primary at low alpha for tinted fills. | Not for text or borders. |
| `fill-diff-added` | `color-mix(in oklch, transparent, var(--status-done) 14%)` | `color-mix(in oklch, transparent, var(--status-done) 14%)` | `color-mix(in oklch, transparent, var(--status-done) 14%)` | `color-mix(in oklch, transparent, var(--status-done) 14%)` | `color-mix(in oklch, transparent, var(--status-done) 14%)` | `color-mix(in oklch, transparent, var(--status-done) 14%)` | Tint behind an added line in a unified diff. | Not for text or borders. |
| `fill-diff-removed` | `color-mix(in oklch, transparent, var(--danger) 14%)` | `color-mix(in oklch, transparent, var(--danger) 14%)` | `color-mix(in oklch, transparent, var(--danger) 14%)` | `color-mix(in oklch, transparent, var(--danger) 14%)` | `color-mix(in oklch, transparent, var(--danger) 14%)` | `color-mix(in oklch, transparent, var(--danger) 14%)` | Tint behind a removed line in a unified diff. | Not for text or borders. |
| `fill-badge` | — | — | `#FF453A` | `#D70015` | — | — | iOS unread / count badge fill (system red). | Not for text or borders. |
| `fill-scrim` | `rgba(0,0,0,0.5)` | `rgba(24,24,27,0.28)` | `rgba(0,0,0,0.5)` | `rgba(0,0,0,0.25)` | `rgba(0,0,0,0.32)` | `rgba(0,0,0,0.32)` | Modal and sheet scrim. | Not for text or borders. |
| `fill-key` | — | — | `rgba(255,255,255,0.1)` | `rgba(0,0,0,0.06)` | `rgba(255,255,255,0.1)` | `rgba(0,0,0,0.06)` | Quick-reply and accessory keycap fill. | Not for text or borders. |
| `fill-key-active` | — | — | `rgba(255,255,255,0.2)` | `rgba(0,0,0,0.1)` | `rgba(255,255,255,0.2)` | `rgba(0,0,0,0.1)` | Keycap fill while pressed. | Not for text or borders. |
| `fill-scrollbar` | `color-mix(in oklch, transparent, var(--fg) 13%)` | `color-mix(in oklch, transparent, var(--fg) 16%)` | `color-mix(in oklch, transparent, var(--fg) 13%)` | `color-mix(in oklch, transparent, var(--fg) 16%)` | `color-mix(in oklch, transparent, var(--fg) 13%)` | `color-mix(in oklch, transparent, var(--fg) 16%)` | Scrollbar thumb on a transparent track. | Not for text or borders. |
| `fill-scrollbar-hover` | `color-mix(in oklch, transparent, var(--fg) 24%)` | `color-mix(in oklch, transparent, var(--fg) 28%)` | `color-mix(in oklch, transparent, var(--fg) 24%)` | `color-mix(in oklch, transparent, var(--fg) 28%)` | `color-mix(in oklch, transparent, var(--fg) 24%)` | `color-mix(in oklch, transparent, var(--fg) 28%)` | Scrollbar thumb on hover. | Not for text or borders. |
| `fill-strong` | `color-mix(in oklch, transparent, var(--fg) 12%)` | `color-mix(in oklch, transparent, var(--fg) 8%)` | `rgba(120,120,128,0.16)` | `rgba(120,120,128,0.2)` | `rgba(120,120,128,0.16)` | `rgba(120,120,128,0.2)` | Strongest translucent fill, reads the same on any surface: active icon button, selected chip. | Not for text or borders. |
| `fill-regular` | `color-mix(in oklch, transparent, var(--fg) 8%)` | `color-mix(in oklch, transparent, var(--fg) 6%)` | `rgba(120,120,128,0.08)` | `rgba(120,120,128,0.16)` | `rgba(120,120,128,0.08)` | `rgba(120,120,128,0.16)` | Regular translucent control fill: inputs, segmented tracks, secondary buttons. | Not for text or borders. |
| `fill-faint` | `color-mix(in oklch, transparent, var(--fg) 4%)` | `color-mix(in oklch, transparent, var(--fg) 4%)` | `rgba(118,118,128,0.06)` | `rgba(118,118,128,0.12)` | `rgba(118,118,128,0.06)` | `rgba(118,118,128,0.12)` | Faintest translucent fill: skeletons and icon bases. | Not for text or borders. |
| `fill-segment` | `rgba(255,255,255,0.05)` | `rgba(0,0,0,0.05)` | `rgba(255,255,255,0.05)` | `rgba(0,0,0,0.05)` | `rgba(255,255,255,0.05)` | `rgba(0,0,0,0.05)` | Neutral track of a segmented control and neutral notice strips on cards (pane-card layout). | Not for text or borders. |
| `fill-segment-on` | `#2A2A32` | `#FFFFFF` | `#2A2A32` | `#FFFFFF` | `#2A2A32` | `#FFFFFF` | Selected segment inside a fill-segment track (pane-card header 终端 \| 对话 toggle). | Not for text or borders. |
| `fill-chip` | → `surface-card` | → `surface-card` | `#2C2C2E` | `#FFFFFF` | → `surface-modal` | → `surface-modal` | Solid key inside a filled track: selected segment. | Not for text or borders. |
| `fill-switch-off` | `rgba(255,255,255,0.16)` | `rgba(0,0,0,0.14)` | `rgba(120,120,128,0.36)` | `rgba(120,120,128,0.16)` | `#34353B` | `#E3E1EA` | Switch track when off. | Not for text or borders. |
| `fill-switch-on` | → `accent` | → `accent` | → `accent` | → `accent` | → `accent` | → `accent` | Switch track when on. Follows the accent. | Not for text or borders. |
| `fill-switch-thumb` | `#FFFFFF` | `#FFFFFF` | `#FFFFFF` | `#FFFFFF` | `#FFFFFF` | `#FFFFFF` | White thumb of system controls, white in every scheme. | Not for text or borders. |

## 角色色族 `accent` / `status-*` / `danger` / `tile-*`（15）

| token | web 深 | web 浅 | iOS 深 | iOS 浅 | Android 深 | Android 浅 | 用途 | 何时不用 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `accent` | `#8B93FF` | `#4F57D9` | `#8B93FF` | `#4F57D9` | `#BCC2FF` | `#4F57D9` | Brand indigo: links, focus, the selected tab, toggles, the iPad sidebar selection. Never a status. | Not for agent status (use status-*) or destructive actions (use danger). |
| `accent-dim` | `rgba(139,147,255,0.14)` | `rgba(79,87,217,0.1)` | `rgba(139,147,255,0.16)` | `rgba(79,87,217,0.1)` | `#3A41A6` | `#DFE0FF` | Accent tinted fill: selected chip, iPad sidebar selection, Android primary-container. | Not for agent status. |
| `status-attention` | `#F2A33A` | `#B45309` | `#FF9F0A` | `#C2410C` | `#FFB86B` | `#A44E00` | Needs you (等你处理): approvals, questions, errors waiting for input. | Not for links, focus, selection or decoration. |
| `status-attention-dim` | `rgba(242,163,58,0.12)` | `rgba(180,83,9,0.09)` | `rgba(255,159,10,0.16)` | `rgba(194,65,12,0.1)` | `#40300F` | `#FFDDB7` | Tinted fill behind needs-you rows and badges. | Not for links, focus, selection or decoration. |
| `status-active` | `#6EA0FF` | `#2563EB` | `#0A84FF` | `#007AFF` | `#8DCDFF` | `#0061A4` | Agent in progress (进行中). The only blue in the UI; never for links or focus. | Not for links, focus or selection; those are accent. Blue means in progress only. |
| `status-active-dim` | `rgba(110,160,255,0.12)` | `rgba(37,99,235,0.09)` | `rgba(10,132,255,0.16)` | `rgba(0,122,255,0.1)` | `#163352` | `#CFE5FF` | Tinted fill behind in-progress badges. | Not for links, focus, selection or decoration. |
| `status-done` | `#45C07F` | `#15803D` | `#30D158` | `#248A3D` | `#7FDB9B` | `#1B6D35` | Finished (已完成). | Not for links, focus, selection or decoration. |
| `status-done-dim` | `rgba(69,192,127,0.14)` | `rgba(21,128,61,0.1)` | `rgba(48,209,88,0.16)` | `rgba(36,138,61,0.12)` | `#1F3A28` | `#C9F0D3` | Tinted fill behind finished badges. | Not for links, focus, selection or decoration. |
| `status-idle` | → `fg-subtle` | → `fg-subtle` | → `fg-subtle` | → `fg-subtle` | → `fg-subtle` | → `fg-subtle` | Idle (空闲): the tertiary text colour. | Not for links, focus, selection or decoration. |
| `status-attention-ring` | `rgba(242,163,58,0.45)` | `rgba(180,83,9,0.32)` | `rgba(255,159,10,0.38)` | `rgba(194,65,12,0.28)` | `rgba(242,163,58,0.45)` | `rgba(180,83,9,0.32)` | Low-saturation ring around a pane card that needs you, focused or not. iOS follows the system orange. | Not for links, focus, selection or decoration. |
| `danger` | `#F87171` | `#DC2626` | `#FF453A` | `#D70015` | `#FFB4AB` | `#BA1A1A` | Danger: destructive actions and error states. | Not for emphasis that is not destructive or an error. |
| `tile-1` | `rgba(69,192,127,0.16)` | `rgba(21,128,61,0.12)` | `rgba(48,209,88,0.18)` | `rgba(36,138,61,0.12)` | `#1F3A28` | `#C9F0D3` | Space initial square fill, green. | Not outside Space initial squares. |
| `tile-2` | `rgba(34,211,238,0.14)` | `rgba(14,116,144,0.12)` | `rgba(100,210,255,0.18)` | `rgba(0,130,153,0.12)` | `#00363F` | `#BEEFF8` | Space initial square fill, cyan. | Not outside Space initial squares. |
| `tile-3` | `rgba(232,121,169,0.16)` | `rgba(190,24,93,0.1)` | `rgba(255,55,95,0.18)` | `rgba(215,0,72,0.1)` | `#5B1134` | `#FFD9E3` | Space initial square fill, pink. | Not outside Space initial squares. |
| `tile-4` | `rgba(242,163,58,0.16)` | `rgba(180,83,9,0.12)` | `rgba(255,159,10,0.18)` | `rgba(194,65,12,0.12)` | `#40300F` | `#FFDDB7` | Space initial square fill, amber. | Not outside Space initial squares. |

## 阴影 `elevation-*`（7）

| token | web 深 | web 浅 | iOS 深 | iOS 浅 | Android 深 | Android 浅 | 用途 | 何时不用 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `elevation-overlay` | `0 10px 30px -6px rgba(0, 0, 0, 0.6), 0 4px 10px -2px rgba(0, 0, 0, 0.45)` | `0 8px 24px -6px rgba(0, 0, 0, 0.14), 0 2px 6px -2px rgba(0, 0, 0, 0.1)` | `0px 4px 16px rgba(0,0,0,0.4)` | `0px 4px 16px rgba(0,0,0,0.1)` | `0px 4px 16px rgba(0,0,0,0.4)` | `0px 4px 16px rgba(0,0,0,0.1)` | Popover, dropdown, tooltip, toast. | Not for dialogs or sheets; use elevation-modal. |
| `elevation-modal` | `0 24px 70px -12px rgba(0, 0, 0, 0.55), 0 8px 22px -8px rgba(0, 0, 0, 0.4)` | `0 24px 70px -18px rgba(0, 0, 0, 0.22)` | `none` | `0px -2px 24px rgba(0,0,0,0.12)` | `none` | `0px -2px 24px rgba(0,0,0,0.12)` | Dialog, sheet. One step above overlay. | Not for menus, popovers or toasts; use elevation-overlay. |
| `elevation-card-hover` | `none` | `0 6px 18px rgba(20, 40, 35, 0.1)` | — | — | — | — | Card hover. Web dark relies on the card-hover surface lift instead. | Not for focus or selection; it only answers pointer hover. |
| `elevation-lift` | `inset 0 1px 0 rgba(255, 255, 255, 0.05), 0 0 0 1px rgba(255, 255, 255, 0.1), 0 10px 28px rgba(0, 0, 0, 0.55)` | `0 0 0 1px rgba(0, 0, 0, 0.06), 0 1px 2px rgba(0, 0, 0, 0.05), 0 8px 24px rgba(0, 0, 0, 0.08)` | `inset 0 1px 0 rgba(255, 255, 255, 0.05), 0 0 0 1px rgba(255, 255, 255, 0.1), 0 10px 28px rgba(0, 0, 0, 0.55)` | `0 0 0 1px rgba(0, 0, 0, 0.06), 0 1px 2px rgba(0, 0, 0, 0.05), 0 8px 24px rgba(0, 0, 0, 0.08)` | `inset 0 1px 0 rgba(255, 255, 255, 0.05), 0 0 0 1px rgba(255, 255, 255, 0.1), 0 10px 28px rgba(0, 0, 0, 0.55)` | `0 0 0 1px rgba(0, 0, 0, 0.06), 0 1px 2px rgba(0, 0, 0, 0.05), 0 8px 24px rgba(0, 0, 0, 0.08)` | Focused pane card: brighter card surface lifted above the others (dark adds a top inner highlight). | Not for unfocused cards; use elevation-rest. |
| `elevation-rest` | `0 0 0 1px rgba(255, 255, 255, 0.06)` | `0 0 0 1px rgba(0, 0, 0, 0.06)` | `0 0 0 1px rgba(255, 255, 255, 0.06)` | `0 0 0 1px rgba(0, 0, 0, 0.06)` | `0 0 0 1px rgba(255, 255, 255, 0.06)` | `0 0 0 1px rgba(0, 0, 0, 0.06)` | Unfocused pane card and grouped settings cards: a neutral 1px ring, no drop shadow. | Not for the focused pane card; use elevation-lift. |
| `elevation-sidebar` | `inset 0 1px 0 rgba(255, 255, 255, 0.05), 0 0 0 0.5px rgba(255, 255, 255, 0.07), 0 0 0 1px rgba(255, 255, 255, 0.1), 0 10px 28px rgba(0, 0, 0, 0.55)` | `0 0 0 0.5px rgba(0, 0, 0, 0.07), 0 0 0 1px rgba(0, 0, 0, 0.06), 0 1px 2px rgba(0, 0, 0, 0.05), 0 8px 24px rgba(0, 0, 0, 0.08)` | — | — | — | — | Floating panel inside the window (desktop sidebar, home panel): a line-hair 0.5px edge plus the lift shadow (decision 0055). | Not for pane cards or the main area; only for panels floating inside the window. |
| `elevation-floating` | — | — | `0px 8px 30px rgba(0,0,0,0.25)` | `0px 8px 30px rgba(0,0,0,0.25)` | — | — | Floating glass that hovers over content: the iOS floating tab bar (IOSInbox). | Not for in-flow cards or sheets; only for glass floating over content. |
