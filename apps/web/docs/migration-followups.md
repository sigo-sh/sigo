# Migration Follow-ups

Opportunities identified during uikit migration that were intentionally skipped (import-only migration policy).
These should be tackled in separate PRs.

## [Button] New prop opportunities

### `loading` prop
- `src/modules/referral/components/BindInvite.tsx:174` — `disabled={loading}` with manual spinner-less state; could replace with `loading={loading}` prop
- `src/modules/rewards/components/tabs/Recommend/BindInvite.tsx:167` — same pattern, `disabled={loading}` could use `loading` prop
- `src/modules/airdrop/pages/MARUWeekly/MaruPrizePool.tsx` — manual loading/disabled state on button; could use `loading` prop

### `radius` prop
- `src/modules/points/components/web/points-airdrop/Agreements.tsx:79` — `className="... rounded-full ..."` could use `radius="full"` prop instead of Tailwind override
- `src/modules/referral/components/BindInvite.tsx:176` — `rounded-[3.125rem]` override; consider `radius="full"` if visual matches
- `src/modules/rewards/components/tabs/Recommend/BindInvite.tsx:169` — same `rounded-[3.125rem]` override

## [Checkbox] New prop opportunities

### `size` prop
- `src/modules/perpetuals/components/ViewHeaderFieldsSetting.tsx` — uses `[&_svg]:!size-3` override; could use `size="md"` and drop the override
- `src/modules/{trade,perpetuals}/components/position/components/PositionsTabToolbar.tsx` — uses `size-3` override; could use `size="sm"` explicitly (matches current default)
- `src/modules/{trade,perpetuals}/components/position/components/ColumnControl.tsx` — same `size-3` override pattern

### `indeterminate` visual state
- `src/modules/{trade,perpetuals}/components/position/components/ColumnControl.tsx` — "select all" pattern across column toggles; natural fit for indeterminate when some-but-not-all columns are selected

## [Form] Visual QA required — layout change from flex to grid

The uikit `FormItem` changed its root layout from `space-y-2` (flex column, `0.5rem` vertical gap via `margin-top`) to `grid gap-2` (CSS grid, `0.5rem` gap applied uniformly between all grid rows). API is 100% compatible and tsc passes, but this is a **pixel-level visual regression risk**.

### Pages that require manual visual QA:
- `src/modules/form/pages/Form.tsx` — form demo page; `FormItem` wraps Username field
- `src/modules/referral/components/DialogBindInvite.tsx` — invite code dialog form (note: the `<Form>` / `<FormField>` block inside is currently commented out / wrapped in commented JSX; still check the rendered dialog)
- `src/modules/referral/components/BindInvite.tsx` — `FormItem className="flex flex-col"` adds a flex override on top of the new `grid gap-2` base; the interaction of `flex flex-col` on a `grid` container is a **specific risk point** — reviewer must verify label/input/message/description stacking renders correctly on both mobile and desktop breakpoints
- `src/modules/rewards/components/tabs/Recommend/BindInvite.tsx` — invite code field with `FormMessage` + `FormDescription` stacked; `FormDescription className="... !mt-3"` margin override may interact differently under grid layout

### Additional style note:
`FormMessage` in uikit drops `font-medium` class (old: `text-sm font-medium text-destructive`, new: `text-sm text-destructive`). Error messages will render slightly lighter weight. This is a minor visual change, not a behavioral regression.

## [RadioGroup] No follow-ups

API is a complete drop-in: same exports (`RadioGroup`, `RadioGroupItem`), same props, same `data-slot` attributes, same default sizing and indicator styling. Two callsites both use only `defaultValue`, `value`, `onValueChange`, `className` (RadioGroup) and `value`, `id`, `className` (RadioGroupItem) — all fully covered. No new-prop simplification opportunities identified.

## [Tooltip] Batch 1 follow-ups

### ~~Deprecated `arrowClassName` prop on `components/Tooltip.tsx` wrapper~~ — Resolved in Post-Batch-4 cleanup

已通过 `packages/uikit/src/ui/tooltip.tsx` 为 `TooltipContent` 新增 `arrowClassName` prop(场景 G 横切扩展),`components/Tooltip.tsx` wrapper 恢复 passthrough;下游两处 `SegmentOrdersQuantityModeSwitch` 的 `fill-fill-page-secondary` 自动恢复生效。同批次 `FundingRateTooltip` ×2 也加上 `arrowClassName` 修复箭头色与浅色背景不一致问题。

### Opportunity: use `TooltipTitle` / `TooltipDescription` for structured content
`packages/uikit/src/ui/tooltip.tsx` exports `TooltipTitle` and `TooltipDescription` slots; `TooltipContent` auto-expands to `w-[320px]` + column layout when a `TooltipTitle` is present. The following callsites currently hand-roll titled/structured tooltip content with `<div>` + Tailwind and could be simplified:
- `src/modules/trade/components/orderbook/components/OrderBookTooltip.tsx`
- `src/modules/perpetuals/components/orderbook/components/OrderBookTooltip.tsx`
- `src/modules/trade/components/orderbook/components/EatingDepthTooltip.tsx`
- `src/modules/perpetuals/components/orderbook/components/EatingDepthTooltip.tsx`
- `src/modules/spot/components/market/SpotOrderBookTooltip.tsx`

## [Popover] Batch 1 follow-ups

### ~~`PopoverArrow` deleted — no `showArrow` equivalent in uikit~~ — Resolved

`packages/uikit/src/ui/popover.tsx` now exports `PopoverArrow`, so app callsites that need an arrow can stay on uikit primitives without importing Radix directly.

### `PopoverContent` default visual change
Default className changed from `w-72 rounded-md bg-popover p-4 text-popover-foreground shadow-xs` to `min-w-[240px] max-w-[768px] overflow-clip rounded-[16px] border border-line-divider-tertiary bg-fill-page-secondary p-4 text-text-primary shadow-[0px_4px_16px_0px_rgba(0,0,0,0.05)]`. **`overflow-clip` is new and may clip child elements that used to overflow the rounded corners** (e.g. checkbox indicators with negative margin, arrow ornaments on custom triggers). All 8 callsites need Task 7 visual QA.

## [Sheet] Batch 2 follow-ups

### New `SheetBody` slot not adopted
uikit exports `SheetBody` with sensible defaults (`flex flex-1 flex-col gap-1.5 overflow-auto p-4 min-h-0`). All 3 callsites roll their own body container using `<TabsContent>` or custom divs. Consider adopting `SheetBody` in a follow-up PR for:
- `src/modules/trade/components/Settings/Settings.tsx` (trade Settings body via TabsContent)
- `src/modules/perpetuals/components/Settings/Settings.tsx` (perpetuals Settings body via TabsContent)
- `src/modules/layout/components/NotificationCenter.tsx` (notification list container)

### Sheet overlay / content no longer offset from header
uikit `SheetContent` and `SheetOverlay` default to covering the full viewport (dropped old `top-14 bottom-0` / `top-14` offsets from the right-side variant). 3 callsites accepted the new behavior during Batch 2 visual QA — sheet now overlays the 56px header. If UX feedback later requests restoring the old behavior, add `!top-14 !bottom-0 !h-auto` to each callsite's `SheetContent` className. Note overlay offset cannot be customized per-callsite (SheetOverlay className is internal to `SheetContent`), so overlay would require a uikit PR.

### `min-w-0` compensation added to 3 callsites
uikit `SheetContent` default includes `min-w-96` (384px). All 3 callsites want 360px and had to add `min-w-0` to suppress the uikit default. If a follow-up PR migrates Settings/Notification to use a `size="sm"` or width variant once uikit Sheet gains variants, the `min-w-0` compensation can be dropped.

### `closeClassName` replaced by Path B composition in NotificationCenter
uikit removed the `closeClassName` prop from `SheetContent`. `src/modules/layout/components/NotificationCenter.tsx` previously passed `closeClassName="top-6 right-4 size-5"` to position the close button 8px lower than uikit's new default `top-4 right-4`. Batch 2 addressed this by passing `showCloseButton={false}` and rendering a custom `<SheetClose>` child with the exact old className. If uikit adds a `closeClassName` prop or a `closePosition` variant, this callsite can drop the custom close and revert to a single prop.

## [DropdownMenu] Batch 3 follow-ups

### `portalContainer` prop added to uikit (cross-cutting Phase 1 commit)

uikit `DropdownMenuContent` originally did not expose Radix Portal's `container` parameter. Batch 3 Phase 1 added `portalContainer?: HTMLElement | null` to both `DropdownMenuContent` (`packages/uikit/src/ui/dropdown-menu.tsx`) and `DialogContent` (`packages/uikit/src/ui/dialog.tsx`, anticipating Batch 4 Dialog migration). Commit `06ca62754`.

All 4 TradingView callsites (`modules/{trade,perpetuals}/components/tradingview/components/features/{KlineSettingsMenu,PriceTypeSelect}.tsx`) pass `portalContainer={typeof document !== "undefined" ? document.getElementById("tvChartContainer") : null}` — Portal mounts inside TradingView chart subtree so menus stay within fullscreen context and respect chart-scoped styles.

### `DropdownMenuCheckboxItem` indicator visual drift — QA accepted

uikit's `DropdownMenuCheckboxItem` renders a lucide `CheckIcon` (no border) as the checked indicator. The legacy shadcn version used a bordered square + inline SVG check. `KlineSettingsMenu` (trade + perpetuals) keeps a handwritten `TriStateCheckbox` (bordered square style) on the "快捷下单" sub-trigger, so within the same menu two indicator styles now coexist.

Visual QA on 2026-04-18 accepted the uikit checkmark style. If later design feedback requests unification (e.g. restore bordered-square style for all checkboxes or change `TriStateCheckbox` to checkmark), extend uikit with `indicatorClassName` / `IndicatorIcon` prop and update callsites — do NOT per-callsite hack with Tailwind overrides (indicator is rendered inside uikit internals via `DropdownMenuPrimitive.ItemIndicator`, not reachable by callsite className).

Affected callsites (same files, both KlineSettingsMenu variants, 4 `DropdownMenuCheckboxItem` usages each): 当前持仓 / 当前委托 / 盈亏平衡 / 预估强平.

## [Select] Batch 4 follow-ups

### Three cross-cutting uikit extensions added during Batch 4

Batch 4 Phase 1 added three props to `packages/uikit/src/ui/select.tsx` so apps/web Select wrappers could preserve pre-migration behavior without forking the uikit primitive:

- **`SelectContent.viewportClassName?: string`** — callsite can style the inner `SelectPrimitive.Viewport`. Renamed from old `viewPortClassName` (apps/web wrappers); uikit chose the lower-case `viewportClassName` for consistency with other "internal slot" props. If a future callsite migration still passes `viewPortClassName`, it will silently do nothing — grep before migrating. Commit `b61fe3179`.
- **`SelectContent.disableMobileSheet?: boolean` (default `false`)** — opt-out for uikit's hardcoded `useIsMobile()` branch that forces `position="item-aligned"` + bottom-sheet animation on narrow viewports. apps/web 的 Select 无论桌面/移动端都要保持 popper 下拉,所以两个 wrapper 都显式传 `disableMobileSheet`。Commit `b61fe3179`. 参见 SKILL.md 场景 J.
- **`SelectTrigger.size?: "sm" | "default" | "none"` (default changed to `"none"` — BREAKING)** — uikit 基类用 `data-[size=default]:h-10` / `data-[size=sm]:h-7` 的 data-attribute 选择器模式。`size="none"` 第三值不匹配任何规则,完全禁用基类尺寸约束,适合 wrapper 完全自定义高度场景。默认从 `"default"` 改为 `"none"` 是 BREAKING——storybook 显式传 args 不受影响,但直接消费 uikit SelectTrigger 的新 callsite 想要 40px 高度必须显式传 `size="default"`. Commits `0d2a80854`(新增 "none")、`d80796ca7`(wrapper 显式传)、`0a5861076`(BREAKING 默认值改动).

### z-[70] compensation added to both Select wrappers

`apps/web/src/components/ui/dialog.tsx`(app-level Dialog,Skip 列入维护)的 content 层 z-index `60`(topmost)高于 uikit SelectContent 的默认 `z-50`,导致 Dialog 内的 Select 下拉被 Dialog 覆盖。两个 wrapper 的默认 selectContent className 都加了 `z-[70]` 补偿,匹配旧 shadcn Select(`z-[70]`)行为。

- `apps/web/src/components/Select.tsx:108` — `"z-[70] border-0 bg-bg-primary group-[]/dialog:bg-fill-input-default box-border rounded-lg"`
- `apps/web/src/components/v2/Select.tsx:108` — `"z-[70] w-full px-4 py-2.5 border border-neutral-700 bg-bg-primary box-border rounded-2xl"`

如果将来 `components/ui/dialog.tsx` 重构为不再使用 z-60,或 uikit 全局提升 overlay 组件的基类 z-index,这个 `z-[70]` 补偿可以去掉。参见 SKILL.md 场景 H(uikit overlay z-index 基类 < 宿主 Dialog z-index).

### 数据槽选择器优先级升级:5 个 callsite 改 `[&>span]:hidden` → `[&_[data-slot=select-value]]:!hidden`

uikit SelectTrigger 基类含 `*:data-[slot=select-value]:flex *:data-[slot=select-value]:items-center *:data-[slot=select-value]:line-clamp-1` 等多条同属性选择器。callsite 用类型选择器 `[&>span]:hidden` 想藏 SelectValue,特异性(0,0,1 vs 0,1,0)输,SelectValue 仍然渲染,页面出现"分段订单 分段订单"双文本。commit `d9c891516` 批量改写如下 5 处:

- `modules/perpetuals/components/createOrder/OrderTypeSwitch.tsx:114`
- `modules/trade/components/createOrder/OrderTypeSwitch.tsx:115`
- `modules/perpetuals/components/ViewHeaderFields.tsx:257`
- `modules/trade/components/ViewHeaderFields.tsx:265`
- `modules/spot/components/order-panel/OrderType.tsx:50`

全部 `[&>span]:hidden` → `[&_[data-slot=select-value]]:!hidden`。`!important` 必须——uikit 基类的 4 条同属性规则都要压过。参见 SKILL.md 场景 I.

### Opportunity: unify two Select wrappers

`apps/web/src/components/Select.tsx`(读 ui-v2)和 `apps/web/src/components/v2/Select.tsx`(读 ui)目前是**功能几乎一致的两份实现**,差别仅在:
- 注入的 `ui` / `ui-v2` 全局配置模块不同
- `displayLabel` / `label` prop 命名略异
- 默认 className 细节

Batch 4 保留两份以最小化改动面。如果后续 ui / ui-v2 配置层统一(或其中一套废弃),两个 wrapper 可合并为一个,省约 140 行重复代码。优先级低——没有正确性风险。

## [Dialog] Skip — intentional non-migration

Decision 2026-04-18: `apps/web/src/components/ui/dialog.tsx` is intentionally excluded from uikit migration. This file is not a shadcn copy but an **app-level Dialog feature layer** with 118 consumer callsites. It implements 8 coupled features that uikit's `DialogContent` does not and should not provide:

1. **Global single-instance overlay + modal stack** (`__modalStack`, `__globalOverlayEl`, `__overlayPref`, `__overlayZIndexes`) — prevents overlay darkening when dialogs stack
2. **`useCloseDialogOnRouteChange`** — auto-closes dialogs on popstate/pushState/hashchange
3. **`draggable = true` default** — all dialogs are draggable by default unless `draggable={false}` passed
4. **Dynamic `zIndex` computation** — `computedZIndex = zIndex ?? (isTopmost ? 60 : 50)` based on modal stack position
5. **`close` / `overlay` custom props** — different naming and semantics from uikit's `showCloseButton`
6. **`DialogTitle draggable` prop + `data-drag-trigger`** — tightly coupled with `DraggableDialog` handle selector
7. **`ui-v2` global className injection** — `dialogContentClassName` / `dialogTitleClassName` / `dialogCloseClassName` / `dialogFooterClassName`
8. **Custom DialogContent composition** — `DialogPortal → flex center → optional DraggableDialog → raw DialogPrimitive.Content + custom close button`

Additionally, uikit `DialogTitle` and `DialogDescription` have different default classNames from the app wrapper (font-size 18px vs 16px; description color `text-muted-foreground` vs `text-foreground`). Forcing these would create 118 subtle visual regressions.

Phase 1 commit `06ca62754` (portalContainer prop) stands as a useful uikit addition even though Dialog migration is deferred — any future simple uikit Dialog usage in apps/web will benefit from it.

**If this file ever needs restructuring**, the correct approach is rename + relocate (e.g. `components/ui/dialog.tsx` → `components/AppDialog.tsx`) to reflect its nature as an app feature component, not a UI primitive. This is a refactor, not a migration.

## [Toast system] Skip — intentional non-migration

Decision 2026-04-18: `apps/web/src/components/ui/toast.tsx`, `toaster.tsx`, `use-toast.tsx` (3 files, 184 consumer callsites via `use-toast`) are intentionally excluded from uikit migration. Like Dialog, this is an **app-level business layer**, not a shadcn copy:

- **`use-toast.tsx`** — module-level `memoryState` + `listeners` queue, `useVisibilityAwareInterval` hook for pause-on-hidden, static `toast.show()` method injecting icons and `playNotificationSound`, reads `toastLimit` / `toastRemoveDelay` from ui-v2 config
- **`toast.tsx`** — `toastVariants` includes business variants `orderSuccess` / `orderFailure`; `(ui as any)?.toastClassName` / `ui?.toastDefaultClassName` / `ui?.toastCloseClassName` / `ui?.toastTitleClassName` / `ui?.toastDescriptionClassName` / `ui?.toastSimpleClassName` injections
- **`toaster.tsx`** — complex same-position toast stacking offset calculation, `(ui as any)?.toastStyle` callback hook

uikit only exports `sonner.tsx` (a sonner library wrapper) with fundamentally different API (no variants, different queue semantics, no `toast.show()` static API). Migrating 184 callsites from the old `toast.show()` / `useToast()` API to sonner's `toast()` would require:
- Rewriting every callsite (not import swap — API signature change)
- Porting `orderSuccess` / `orderFailure` business variants to sonner custom styles
- Replacing global toast queue with sonner's queue (different pause-on-hidden, limit, remove-delay semantics)

Cost-benefit does not justify the change. If a future goal requires sonner adoption, that is a separate initiative with its own RFC.

## Migration scope (as of Batch 4 complete)

With Dialog and toast system marked Skip:

- ✅ Batch 1 — Tooltip + Popover
- ✅ Batch 2 — Sheet
- ✅ Batch 3 — DropdownMenu
- ✅ Batch 4 — Select
- 📌 Skip — Dialog, toast system (documented above)

After Batch 4 合并回 `feature/migrate-uikit-component`,`apps/web/src/components/ui/` 只剩两个 app-level feature layer(`dialog.tsx`、toast 三件套)。这些文件**不是**清理候选。

Batch 4 沉淀的 uikit 横切改动(viewportClassName / disableMobileSheet / size="none" / 默认 size 改为 "none")已进入 uikit 公共 API,对未来 Batch 5+ 可能的 overlay 组件迁移直接可用。Batch 5 如迁其他 overlay(HoverCard / Menubar / ContextMenu),优先按 skill 场景 H 预检 z-index、场景 I 预检 data-slot 选择器、场景 J 评估是否需要 opt-out prop。
