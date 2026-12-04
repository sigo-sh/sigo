---
component: apps/web/src/ui/segmented-toggle-group.tsx#SegmentedToggleGroup
---

# SegmentedToggleGroup

Single-select segmented control used for Settings density (`Comfortable / Compact`), pane header `Terminal / Chat`, and inline `$ / %` toggles. Styled as a subtle capsule track with a white/elevated sliding thumb per design decision [0055](../../../../docs/design/decisions/0055-desktop-macos-native-style.md), shown in [PaneCard](../../../../docs/design/PaneCard.dc.html) and [DeskShell](../../../../docs/design/DeskShell.dc.html).

## Structure

- Root (`SegmentedToggleGroup`): single-select `ToggleGroup`, `rounded-capsule` track on `fill-regular`, padding 2, item gap 2.
- Item (`SegmentedToggleGroupItem`): `rounded-capsule`, inactive items use `fg-muted` on transparent fill; selected item renders the thumb with `surface-popover` (`surface-float` on Web) + `elevation-rest` hairline and `fg` text.

## Variants

- `segmentSize="xs"` (default): height 18, `label` typography, `font-medium` when selected.
- `segmentSize="sm"`: height 26, `body-sm` typography, `font-semibold` when selected.

## States

- `value`: active item value

The selected item renders as the raised neutral thumb; disabled items inherit `ToggleGroupItem` disabled styling.

## Props mapping

| Board           | Code          | Notes                                                        |
| --------------- | ------------- | ------------------------------------------------------------ |
| `aria-selected` | `value`       | Board sets per-tab attribute; code controls via root `value` |
| —               | `segmentSize` | Approximates the board's 28px / 22px tiers (`sm` / `xs`)     |

## Tokens

- `fill-regular`: capsule track background
- `surface-popover`: active thumb fill
- `elevation-rest`: active thumb hairline shadow
- `fg`: selected item text
- `fg-muted`: unselected item text

## Accessibility

Radix `ToggleGroup type="single"`: items carry `role="radio"` and `aria-checked`, with arrow-key navigation. Callers provide `aria-label` on the root.

## Do not

- Do not fill the selected thumb with `accent` (decision 0055 keeps it neutral).
- Do not override item radius or fill at call sites.

## Deviations

The board uses `role="tablist"` / `role="tab"`; code preserves `ToggleGroup` radio semantics because the control switches view modes of a single region rather than separate tabpanels.
