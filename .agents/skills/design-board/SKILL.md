---
name: design-board
description: Use when creating or editing `docs/design/*.dc.html` design boards—covering board structure conventions, `data-props` state matrices, shared component imports, updating `manifest.json`, exporting `spec.md` via `pnpm design:generate`, rendering local state PNGs via `pnpm design:render`, syncing token stylesheets, and calibrating local renders. Use `design-system` for tokens/UI components, `coding-standards` for implementing UI from boards, and `design-review` before delivery.
---

# Design Boards: Authoring & Updating

Design boards (`docs/design/<Board>.dc.html`) are the L3 screen-level source of truth. Two repository artifacts derive from them without requiring any external canvas tool:

1. `docs/design/export/<Board>.spec.md` — generated and committed via `pnpm design:generate`.
2. `docs/design/export/<Board>/<state>.<theme>.png` — rendered locally (gitignored) via `pnpm design:render`.

Board × state × platform implementation mappings live solely in `docs/design/manifest.json`.

## 1. Locate Context

- Find existing boards in [docs/design/README.md](../../../docs/design/README.md) and `docs/design/manifest.json`. When editing an existing board, read its `export/<Board>.spec.md` and run `pnpm design:render <Board>` first.
- Read [docs/design/principles.md](../../../docs/design/principles.md) and relevant entries in [docs/design/decisions/README.md](../../../docs/design/decisions/README.md).
- Confirm product scope/copy trade-offs with the requester; resolve visual details using established principles and decisions. Record new design decisions in `docs/design/decisions/NNNN-*.md` and index them in `decisions/README.md`.

Done when you know which board group this belongs to, which shared components it reuses, and its exact state axes.

## 2. Author `.dc.html` Source

Edit `docs/design/<Board>.dc.html` directly following these conventions:

- **Registration**: add `title`, `w`, `h`, `x`, `y` in `docs/design/canvas.json` under `boards.<file>` (e.g., 1440×900 for Desktop, 390×844 for iPhone, matching sibling boards). Use `<html lang="en">`.
- **Stylesheets**: reference `./support.js` and the platform token stylesheet in `<head>` (`sigo-desk.css` for Desktop/Web, `sigo-ios.css` for iOS/iPad, `sigo-android.css` for Android). Bind root `class="{{themeClass}}"` (`sd-dark`/`sd-light`, `si-*`, or `sa-*`).
- **Tokens only**: use `var(--<token>)` from [tokens.md](../../../docs/design-system/tokens.md). Add missing tokens via `design-system` first. Avoid literal colors exceeding `docs/design/literal-colors.baseline.json` (brand marks exempt per Design Decision 0042), and never redefine token custom properties inside board `<style>` blocks (`docs/design/token-redefinitions.baseline.json`). Tighten baselines with `pnpm design:baseline` / `pnpm tokens:baseline` when clearing legacy entries.
- **State matrix**: inside `<script type="text/x-dc" data-dc-script data-props='...'>`, declare every switchable state besides `theme` (`dark`/`light`) as an `enum` or `boolean` prop, and set `$preview` to board dimensions. Only `enum`/`boolean` props generate manifest/PNG state axes.
- **Shared components**: reuse `<dc-import name="<Component>" ...>` (`DeskShell`, `PaneCard`, `ChatThread`, `RequestCard`, `DeskSettingsNav`) with kebab-case attributes where slots are not required. If changing a shared component board's props, update the code component and its `.spec.md` via `design-system` (or record a manifest deviation).
- **Semantic markup**: use semantic elements (`section`, `button`, `h1`, etc.), `role`/`aria-label`, `sc-if`/`sc-for`, and inline SVG icons so `spec.md` captures clean structure.
- **Terminology**: use canonical English product terms from [GLOSSARY.md](../../../GLOSSARY.md) and [ADR-0029](../../../docs/adr/0029-english-only-product-and-terminology.md) (`Computer`, `Remote machine`, `Needs you`, `Waiting for reply`, `Observing`, never `read-only` or `Run` in UI copy).

Done when `pnpm tokens:check` and `pnpm design:check` report zero errors on the board.

## 3. Update Manifest & Export

1. Add or update entries in `docs/design/manifest.json` for each state group × platform:
   - `state`: `data-props` values (`a|b` for multiple values).
   - `target`: route or `path#Export`.
   - `fixture`: single string with prefix `gallery:<GalleryId>` (`apps/web/src/gallery/catalog.ts`), `mobile-gallery:<Component>`, `e2e:<repo-relative-spec>#<exact test title>`, or `manual:<skill>` (must match `.agents/skills/<skill>/SKILL.md`). Required for `implemented`/`partial`; forbidden for `not-started`.
   - `status`: `implemented` | `partial` | `not-started`.
   - `deviations`: list any intentional differences from code with an issue/ticket reference.
2. Run `pnpm design:generate` to regenerate `export/<Board>.spec.md` and update `docs/design/README.md`.
3. Run `pnpm design:check` and confirm zero errors (template rendering, `<dc-import>`, token refs, and fixtures all pass).

## 4. Render Locally & Inspect PNGs

```sh
pnpm design:render <Board>                                  # all states × themes in spec.md
pnpm design:render <Board> --state <axis>=<value> --theme light
```

PNGs are written to `docs/design/export/<Board>/` (gitignored, 2× scale at `canvas.json` dimensions). Inspect every rendered PNG for layout, copy, state differences, dark/light themes, overflow, and unresolved `{{...}}` placeholders. See [docs/design/export/README.md](../../../docs/design/export/README.md) for renderer details.

## 5. Syncing Token Stylesheets & Calibration (Optional External Canvas)

If maintainers also mirror boards to an external design canvas:

- Syncing regenerated token stylesheets (`sigo-desk.css`, `sigo-ios.css`, `sigo-android.css`) updates `docs/design/canvas-stylesheets.json` (`uploaded` hash + `blob` path) so local `design:render` maps blob URLs back to repo stylesheets.
- When changing `tooling/design/src/render.ts` or introducing new template constructs, calibrate local renders against reference exports using `.agents/skills/design-review/side-by-side.mjs` and record verified boards in `docs/design/export/README.md`.
- Contributors without access to any private canvas skip external publishing and note it as unverified—all repository exports and checks work 100% locally.

## Wrap-Up

- Confirm `pnpm check` passes.
- Hand off UI implementation to `coding-standards` ("Design-First UI") and verify before delivery with `design-review`.
