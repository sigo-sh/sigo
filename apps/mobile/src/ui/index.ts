// ui 唯一公开入口：外部只准 `import { … } from "../ui"`，不要深 import 子目录。
// foundation：token 消费面（命中区 / 圆角 / 动效 / tone / 平台判定）。
export { hitSlopFor, verticalHitSlop, MIN_HIT_TARGET } from "./foundation/hitTarget";
export { capsule, capsuleShape, concentric, RAD } from "./foundation/radius";
export { motionDurations, motionEasings } from "./foundation/motionTokens";
export { toneClass, type TextTone } from "./foundation/toneClass";
export {
  supportsLiquidGlass,
  type PlatformInfo,
} from "./foundation/liquidGlass";

// primitives：纯视觉、零业务。
export { Button } from "./primitives/button/Button";
export { Card, type CardPadding, type CardRadius } from "./primitives/card/Card";
export { Icon } from "./primitives/icon/Icon";
export type { IconProps } from "./primitives/icon/iconProps";
export type { IconName } from "./foundation/iconName";
export { Spinner, type SpinnerTone } from "./primitives/spinner/Spinner";
export { Tag, type TagTone } from "./primitives/tag/Tag";
export { Divider } from "./primitives/divider/Divider";
export { Skeleton, SkeletonBlocks } from "./primitives/skeleton/Skeleton";
export { skeletonSlotKeys } from "./primitives/skeleton/skeletonSlotKeys";
export { LineTabs, type LineTabSize } from "./primitives/line-tabs/LineTabs";
export { useLineTabsIndicator } from "./primitives/line-tabs/useLineTabsIndicator";
export {
  PillTabs,
  type PillTabsOverflow,
  type PillTabsRole,
  type PillTabsSize,
  type PillTabsVariant,
} from "./primitives/pill-tabs/PillTabs";
export { IconButton, type IconButtonProps } from "./primitives/icon-button/IconButton";
export { GlassIconButton } from "./primitives/glass-icon-button/GlassIconButton";
export { HeaderCapsuleButton } from "./primitives/header-capsule-button/HeaderCapsuleButton";
export {
  GlassBackdrop,
  type GlassBackdropShape,
} from "./primitives/glass-backdrop/GlassBackdrop";

// patterns：组合其他原语、仍零业务。
export {
  ActionMenu,
  type ActionMenuAction,
  type ActionMenuProps,
} from "./patterns/action-menu/ActionMenu";
export { Menu, type MenuOption, type MenuProps } from "./patterns/menu/Menu";
export {
  ContextMenu,
  type ContextMenuAction,
  type ContextMenuProps,
} from "./patterns/context-menu/ContextMenu";
export { ChoiceSheet, type ChoiceOption } from "./patterns/choice-sheet/ChoiceSheet";
export { InfoSheet, type InfoSheetProps } from "./patterns/info-sheet/InfoSheet";
export {
  SheetHeader,
  type SheetHeaderAction,
  type SheetHeaderIconAction,
} from "./patterns/sheet-header/SheetHeader";
export { BackButton } from "./patterns/back-button/BackButton";
export { Header, type HeaderBarIcon, type HeaderProps } from "./patterns/header/Header";
export { BottomActionBar } from "./patterns/bottom-action-bar/BottomActionBar";
export {
  Callout,
  type CalloutAction,
  type CalloutTone,
} from "./patterns/callout/Callout";
export { StatePanel } from "./patterns/state-panel/StatePanel";
export { ErrorCard } from "./patterns/error-card/ErrorCard";
export { DegradedNotice } from "./patterns/degraded-notice/DegradedNotice";
export { RetryRow, type RetryRowProps } from "./patterns/retry-row/RetryRow";
export { LoadingPanel } from "./patterns/loading-panel/LoadingPanel";
export { EmptyState, type EmptyStateAction } from "./patterns/empty-state/EmptyState";
export { SkeletonList, type SkeletonSlot } from "./patterns/skeleton-list/SkeletonList";
export { LoadMoreButton } from "./patterns/load-more-button/LoadMoreButton";
export { SettingsGroup } from "./patterns/settings-group/SettingsGroup";
export {
  SettingsRow,
  type SettingsRowMenu,
  type SettingsRowProps,
} from "./patterns/settings-row/SettingsRow";
export { SwipeTabs, type SwipeTabSpec } from "./patterns/swipe-tabs/SwipeTabs";

// infra：底座与门（原生 sheet、pager、平台退化、破坏性确认）。
export {
  Sheet,
  type SheetProps,
  type SheetSize,
  type SheetSurface,
} from "./infra/sheet/Sheet";
export { useSheet, useSheetWith, type SubjectSheet } from "./infra/sheet/useSheet";
export { useSheetBodyAlive } from "./infra/sheet/useSheetBodyAlive";
export type { SheetController, SheetOutcome } from "./infra/sheet/sheetSession";
export { SheetScrollView, type SheetScrollViewProps } from "./infra/sheet/SheetScrollView";
export {
  SheetFlashList,
  type SheetFlashListProps,
} from "./infra/sheet/SheetFlashList";
export {
  dismissAllSheets,
  isSheetOpen,
  subscribeSheetIdle,
  useIsSheetOpen,
  useIsSheetOccludingScreen,
} from "./infra/sheet-presence/sheetPresence";
export { sheetBodyListMaxHeight } from "./infra/sheet/nativeSheetMetrics";
export {
  useConfirmDestructive,
  type ConfirmDestructiveRequest,
} from "./infra/confirm-destructive/useConfirmDestructive";
export { ContentScrollAnchor } from "./infra/content-scroll-anchor/ContentScrollAnchor";
export {
  DrawerEdgeHost,
} from "./infra/drawer-edge/DrawerEdgeHost";
export type {
  DrawerEdgeHostProps,
  DrawerEdgePanEvent,
  DrawerEdgePanState,
} from "./infra/drawer-edge/drawerEdgeHostProps";
export { Screen, type ScreenSurface } from "./infra/screen/Screen";
