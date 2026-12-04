---
component: apps/mobile/src/ui/patterns/home-tab-bar/HomeTabBar.tsx#HomeTabBar
---

# HomeTabBar

Home screen container and native bottom tab bar for `Inbox` and `Spaces`, built on native `NativeTabs` per [design decision 0018](../../../../../../docs/design/decisions/0018-platform-visual-style.md).

## Structure

A local `ExpoRoot` hosts the `index` (`Inbox`) and `spaces` routes with caller-supplied screen contents. `NativeTabs` provides system materials, layout, typography, hit targets, active pill, and transitions. On iOS, tab safe areas include the bottom bar height and scroll content consumes the live inset; on Android, `NativeTabs` handles system bar avoidance without a hardcoded height.

## Variants

iOS renders native Liquid Glass and SF Symbols (or the system native tab bar on older OS versions). Android renders Material 3 navigation and Material icons.

## States

`selected` toggles between `inbox` and `spaces` while preserving tab state. `hidden` hides the bottom bar while keeping the container mounted when Settings overlays the home tabs. Badges hide at zero and cap at `99+`.

## Props mapping

No standalone component board; implemented per design decision 0018.

| Code prop             | Notes                                                                   |
| --------------------- | ----------------------------------------------------------------------- |
| `items`               | Tab labels, platform native icons, `Needs you` badge count, a11y labels |
| `selected`/`onSelect` | Two-way sync with app shell for push deep links and terminal returns    |
| `inbox` / `spaces`    | Screen content for the two home tabs                                    |
| `hidden`              | Hides the bottom bar while Settings is open                             |

## Tokens

- `fg`: native active tint color
- `surface-canvas`: Android bottom bar and Inbox background
- `surface-grouped`: Spaces background
- `fill-regular`: Android neutral active indicator

## Accessibility

Native tab bar supplies tab roles and selection state; tab accessibility labels include the `Needs you` count. Reduce Transparency and Reduce Motion are respected by native controls.

## Do not

- Do not hand-draw an active pill or hardcode height, font size, shadow, or glass parameters.
- On iOS, do not paint an opaque bar background, shrink on scroll, or strip blur at scroll edges.
- Do not let tab routes intercept scan, terminal, or account deep links; the app shell handles them.
- Do not reserve bottom space with a hardcoded tab bar height.

## Deviations

Replaces the fixed capsule bar in the earlier `IOSInbox` board per design decision 0018.
