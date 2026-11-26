// ui 唯一公开入口：外部只准 `import { … } from "../ui/index.ts"`，不要深 import 子目录。
// foundation：token 消费面（命中区 / 圆角 / 动效 / tone / 平台判定）。
export { hitSlopFor, verticalHitSlop, MIN_HIT_TARGET } from "./foundation/hitTarget.ts";
export { capsule, capsuleShape, concentric, RAD } from "./foundation/radius.ts";
export { motionDurations, motionEasings } from "./foundation/motionTokens.ts";
export { surfaceFade } from "./foundation/surfaceFade.ts";
export { toneClass, type TextTone } from "./foundation/toneClass.ts";
export { supportsLiquidGlass, type PlatformInfo } from "./foundation/liquidGlass.ts";

// primitives：纯视觉、零业务。
export { Button } from "./primitives/button/Button.tsx";
export { Card, type CardPadding, type CardRadius } from "./primitives/card/Card.tsx";
export { Icon } from "./primitives/icon/Icon.tsx";
export type { IconProps } from "./primitives/icon/iconProps.ts";
export { ICON_SF_SYMBOLS, type IconName } from "./foundation/iconName.ts";
export { Spinner, type SpinnerTone } from "./primitives/spinner/Spinner.tsx";
export { Tag, type TagTone } from "./primitives/tag/Tag.tsx";
export { Divider } from "./primitives/divider/Divider.tsx";
export { Skeleton, SkeletonBlocks } from "./primitives/skeleton/Skeleton.tsx";
export { skeletonSlotKeys } from "./primitives/skeleton/skeletonSlotKeys.ts";
export { Input, type InputProps } from "./primitives/input/Input.tsx";
export { Checkbox } from "./primitives/checkbox/Checkbox.tsx";
export { Chip } from "./primitives/chip/Chip.tsx";
export { DropButton } from "./primitives/drop-button/DropButton.tsx";
export { FieldError } from "./primitives/field-error/FieldError.tsx";
export { PercentSlider } from "./primitives/percent-slider/PercentSlider.tsx";
export {
  PERCENT_NOTCHES,
  clampPercent,
  notchInBand,
  positionToPercent,
  snapToNotch,
} from "./primitives/percent-slider/percentSliderMath.ts";
export { Segmented } from "./primitives/segmented/Segmented.tsx";
export { TimePicker } from "./primitives/time-picker/TimePicker.tsx";
export { Toggle } from "./primitives/toggle/Toggle.tsx";
export { LineTabs, type LineTabSize } from "./primitives/line-tabs/LineTabs.tsx";
export { useLineTabsIndicator } from "./primitives/line-tabs/useLineTabsIndicator.ts";
export {
  PillTabs,
  type PillTabsOverflow,
  type PillTabsRole,
  type PillTabsSize,
  type PillTabsVariant,
} from "./primitives/pill-tabs/PillTabs.tsx";
export { IconButton, type IconButtonProps } from "./primitives/icon-button/IconButton.tsx";
export { GlassIconButton } from "./primitives/glass-icon-button/GlassIconButton.tsx";
export { HeaderCapsuleButton } from "./primitives/header-capsule-button/HeaderCapsuleButton.tsx";
export {
  GlassBackdrop,
  type GlassBackdropShape,
} from "./primitives/glass-backdrop/GlassBackdrop.tsx";

// 线 D（SIGO-87）：状态徽标、未读标题、Space 方块、终端按键。
export {
  STATUS_LABEL,
  StatusDot,
  StatusLabel,
  statusColor,
  type Status,
} from "./primitives/status-badge/StatusBadge.tsx";
export {
  UNREAD_LABEL,
  UnreadTitle,
  unreadLabel,
  unreadTitleClassName,
} from "./primitives/unread-title/UnreadTitle.tsx";
export { SpaceTile } from "./primitives/space-tile/SpaceTile.tsx";
export { spaceTileTone, type SpaceTileTone } from "@sigo/design-tokens";
export { KeyCap } from "./primitives/key-cap/KeyCap.tsx";

// 数据展示：布局、键值行、统计格、空态、排序。
export { Inset } from "./primitives/inset/Inset.tsx";
export { Row, type RowSize, type RowTone } from "./primitives/row/Row.tsx";
export { SectionTitle } from "./primitives/section-title/SectionTitle.tsx";
export { GridCell, type GridCellTone } from "./primitives/grid-cell/GridCell.tsx";
export { Stat, type StatSize, type StatTone, type StatVariant } from "./primitives/stat/Stat.tsx";
export {
  IconHero,
  type IconHeroSize,
  type IconHeroTone,
} from "./primitives/icon-hero/IconHero.tsx";
export { KeyedFadeIn } from "./primitives/keyed-fade-in/KeyedFadeIn.tsx";
export {
  CardButton,
  type CardButtonSize,
  type CardButtonTone,
} from "./primitives/card-button/CardButton.tsx";
export { ListEmpty } from "./primitives/list-empty/ListEmpty.tsx";
export { SortControl } from "./primitives/sort-control/SortControl.tsx";
export { SortHeader, type SortHeaderSize } from "./primitives/sort-header/SortHeader.tsx";
export type { SortDirection } from "./primitives/sort-control/sortDirection.ts";

// 地址 / 地址可视化 / 二维码。
export { CopyableAddress } from "./primitives/copyable-address/CopyableAddress.tsx";
export { checksumAddress, shortAddress } from "./primitives/copyable-address/addressFormat.ts";
export { Blockie } from "./primitives/blockie/Blockie.tsx";
export { QrCard, type QrCardSize } from "./primitives/qr-card/QrCard.tsx";

// 图表：面积曲线、迷你走势、scrub（拖动读数）视觉件 + 手势 + 命中数学。
export { AreaCurve } from "./primitives/area-curve/AreaCurve.tsx";
export {
  areaCurvePoints,
  pointsToAreaPath,
  pointsToPolyline,
  type CurvePoint,
} from "./primitives/area-curve/areaCurveMath.ts";
export { Sparkline } from "./primitives/sparkline/Sparkline.tsx";
export {
  ScrubCrosshair,
  ScrubDot,
  ScrubReadout,
  ScrubTimestamp,
  type ScrubTrack,
  type ScrubTrackPoint,
} from "./primitives/chart-scrub-layer/ChartScrubLayer.tsx";
export { useChartScrubGesture } from "./primitives/chart-scrub-layer/useChartScrubGesture.ts";
export {
  NO_HIT,
  hitTestPlotX,
  nearestPointIndexByX,
  scrubValueAt,
  stackReadoutY,
  stackReadoutYByAnchor,
  type ScrubPlotBox,
  type ScrubPoint,
  type ScrubStackLimits,
} from "./primitives/chart-scrub-layer/chartScrubMath.ts";

// patterns：组合其他原语、仍零业务。
export { Field, type FieldProps, type FieldSize } from "./patterns/field/Field.tsx";
export { SearchField, type SearchFieldProps } from "./patterns/search-field/SearchField.tsx";
export {
  TextareaField,
  type TextareaFieldProps,
} from "./patterns/textarea-field/TextareaField.tsx";
export {
  ActionMenu,
  type ActionMenuAction,
  type ActionMenuProps,
} from "./patterns/action-menu/ActionMenu.tsx";
export { Menu, type MenuOption, type MenuProps } from "./patterns/menu/Menu.tsx";
export {
  ContextMenu,
  type ContextMenuAction,
  type ContextMenuProps,
} from "./patterns/context-menu/ContextMenu.tsx";
export { ChoiceSheet, type ChoiceOption } from "./patterns/choice-sheet/ChoiceSheet.tsx";
export { InfoSheet, type InfoSheetProps } from "./patterns/info-sheet/InfoSheet.tsx";
export {
  SheetHeader,
  type SheetHeaderAction,
  type SheetHeaderIconAction,
} from "./patterns/sheet-header/SheetHeader.tsx";
export { BackButton } from "./patterns/back-button/BackButton.tsx";
export { Header, type HeaderBarIcon, type HeaderProps } from "./patterns/header/Header.tsx";
export { BottomActionBar } from "./patterns/bottom-action-bar/BottomActionBar.tsx";
export { HoldButton } from "./patterns/hold-button/HoldButton.tsx";
export { Callout, type CalloutAction, type CalloutTone } from "./patterns/callout/Callout.tsx";
export { StatePanel } from "./patterns/state-panel/StatePanel.tsx";
export { ErrorCard } from "./patterns/error-card/ErrorCard.tsx";
export { DegradedNotice } from "./patterns/degraded-notice/DegradedNotice.tsx";
export { RetryRow, type RetryRowProps } from "./patterns/retry-row/RetryRow.tsx";
export { LoadingPanel } from "./patterns/loading-panel/LoadingPanel.tsx";
export { EmptyState, type EmptyStateAction } from "./patterns/empty-state/EmptyState.tsx";
export { SkeletonList, type SkeletonSlot } from "./patterns/skeleton-list/SkeletonList.tsx";
export { LoadMoreButton } from "./patterns/load-more-button/LoadMoreButton.tsx";
export { SettingsGroup } from "./patterns/settings-group/SettingsGroup.tsx";
export {
  SettingsRow,
  type SettingsRowMenu,
  type SettingsRowProps,
} from "./patterns/settings-row/SettingsRow.tsx";
export { SwipeTabs, type SwipeTabSpec } from "./patterns/swipe-tabs/SwipeTabs.tsx";
export { ActionCard } from "./patterns/action-card/ActionCard.tsx";
export { ListItem, useListItemInsets } from "./patterns/list-item/ListItem.tsx";
export { ListSectionHeader } from "./patterns/list-section-header/ListSectionHeader.tsx";
// Android 页面顶栏（M3 small top app bar）；iOS 用大标题，不引用它。
export { TopAppBar } from "./patterns/top-app-bar/TopAppBar.android.tsx";
// 首页底部标签栏：Metro 按后缀分派到 FloatingTabBar（iOS 悬浮玻璃胶囊）或 NavigationBar（Android M3）。
export { HOME_TAB_BAR_CLEARANCE, HomeTabBar } from "./patterns/home-tab-bar/HomeTabBar.tsx";
export type { TabBarItem, TabBarProps } from "./patterns/home-tab-bar/tabBarProps.ts";

// 聊天组合件：只认结构类型，不 import 业务 context；卡片渲染由壳注册。
export { Bubble } from "./patterns/chat/Bubble.tsx";
export {
  CardSlot,
  ChatCardRegistryProvider,
  type ChatCardRegistry,
  type ChatCardRenderer,
} from "./patterns/chat/CardSlot.tsx";
export { ChatSurface } from "./patterns/chat/ChatSurface.tsx";
export { DateDivider } from "./patterns/chat/DateDivider.tsx";
export { dateDividerLabel } from "./patterns/chat/dateDividerLabel.ts";
export { CHAT_MENU_ACTIONS, hasMenuActions } from "./patterns/chat/chatActions.ts";
export { TriggerPicker, type TriggerPickerOption } from "./patterns/chat/TriggerPicker.tsx";
export {
  MessageActions,
  firstEmojiOf,
  type ChatMessageActionLabels,
} from "./patterns/chat/MessageActions.tsx";
export {
  MessageRow,
  type MessageRowLabels,
  type MessageRowProps,
} from "./patterns/chat/MessageRow.tsx";
export { ReactionBar } from "./patterns/chat/ReactionBar.tsx";
export { ReplyPreview, ReplyQuote } from "./patterns/chat/ReplyPreview.tsx";
export { RichText } from "./patterns/chat/RichText.tsx";
export type {
  ChatAction,
  ChatAttachment,
  ChatAuthor,
  ChatAuthorKind,
  ChatContent,
  ChatMessageStatus,
  ChatMessageView,
  ChatReaction,
  ChatReplyRef,
  ChatTimeMark,
  Entity,
  RichBlock,
  RichInline,
} from "./patterns/chat/chatTypes.ts";
export {
  ChatComposer,
  type ChatComposerAttachment,
  type ChatComposerAttachmentAction,
  type ChatComposerProps,
} from "./patterns/chat-composer/ChatComposer.tsx";

// infra：底座与门（原生 sheet、pager、平台退化、破坏性确认）。
export { Sheet, type SheetProps, type SheetSize, type SheetSurface } from "./infra/sheet/Sheet.tsx";
export { useSheet, useSheetWith, type SubjectSheet } from "./infra/sheet/useSheet.ts";
export { useSheetBodyAlive } from "./infra/sheet/useSheetBodyAlive.ts";
export type { SheetController, SheetOutcome } from "./infra/sheet/sheetSession.ts";
export { SheetScrollView, type SheetScrollViewProps } from "./infra/sheet/SheetScrollView.tsx";
export { SheetFlashList, type SheetFlashListProps } from "./infra/sheet/SheetFlashList.tsx";
export {
  dismissAllSheets,
  isSheetOpen,
  subscribeSheetIdle,
  useIsSheetOpen,
  useIsSheetOccludingScreen,
} from "./infra/sheet-presence/sheetPresence.ts";
export { sheetBodyListMaxHeight } from "./infra/sheet/nativeSheetMetrics.ts";
export { FormScrollView } from "./infra/form-scroll-view/FormScrollView.tsx";
export {
  KEYBOARD_BOTTOM_OFFSET,
  type FormScrollViewProps,
  type FormScrollViewRef,
} from "./infra/form-scroll-view/formScrollViewProps.ts";
export {
  useConfirmDestructive,
  type ConfirmDestructiveRequest,
} from "./infra/confirm-destructive/useConfirmDestructive.ts";
export { ContentScrollAnchor } from "./infra/content-scroll-anchor/ContentScrollAnchor.tsx";
export { DrawerEdgeHost } from "./infra/drawer-edge/DrawerEdgeHost.tsx";
export type {
  DrawerEdgeHostProps,
  DrawerEdgePanEvent,
  DrawerEdgePanState,
} from "./infra/drawer-edge/drawerEdgeHostProps.ts";
export { Screen, type ScreenSurface } from "./infra/screen/Screen.tsx";

// 底座：虚拟化列表、横滑页身、滑动动作、下拉刷新、剪贴板。
export {
  FlashList,
  type FlashListRef,
  type ListRenderItemInfo,
} from "./infra/flash-list/FlashList.ts";
export { SwipePager } from "./infra/swipe-pager/SwipePager.tsx";
export {
  useSwipeTabsPager,
  type SwipeTabsPagerBinding,
} from "./infra/swipe-pager/useSwipeTabsPager.ts";
export {
  isPageMounted,
  pageHeightAtPosition,
  pagerBoxHeight,
} from "./infra/swipe-pager/tabPagerMath.ts";
export { SwipeActions, type SwipeAction } from "./infra/swipe-actions/SwipeActions.tsx";
export { PullRefreshControl } from "./infra/pull-refresh-control/PullRefreshControl.tsx";
export { useCopy, type CopyApi } from "./infra/use-copy/useCopy.ts";
