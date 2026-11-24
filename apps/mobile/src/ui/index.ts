// ui 唯一公开入口：外部只准 `import { … } from "../ui"`，不要深 import 子目录。
// foundation：token 消费面（命中区 / 圆角 / 动效 / tone / 平台判定）。
export { hitSlopFor, verticalHitSlop, MIN_HIT_TARGET } from "./foundation/hitTarget";
export { capsule, capsuleShape, concentric, RAD } from "./foundation/radius";
export { motionDurations, motionEasings } from "./foundation/motionTokens";
export { surfaceFade } from "./foundation/surfaceFade";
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
export { ICON_SF_SYMBOLS, type IconName } from "./foundation/iconName";
export { Spinner, type SpinnerTone } from "./primitives/spinner/Spinner";
export { Tag, type TagTone } from "./primitives/tag/Tag";
export { Divider } from "./primitives/divider/Divider";
export { Skeleton, SkeletonBlocks } from "./primitives/skeleton/Skeleton";
export { skeletonSlotKeys } from "./primitives/skeleton/skeletonSlotKeys";
export { Input, type InputProps } from "./primitives/input/Input";
export { Checkbox } from "./primitives/checkbox/Checkbox";
export { Chip } from "./primitives/chip/Chip";
export { DropButton } from "./primitives/drop-button/DropButton";
export { FieldError } from "./primitives/field-error/FieldError";
export { PercentSlider } from "./primitives/percent-slider/PercentSlider";
export {
  PERCENT_NOTCHES,
  clampPercent,
  notchInBand,
  positionToPercent,
  snapToNotch,
} from "./primitives/percent-slider/percentSliderMath";
export { Segmented } from "./primitives/segmented/Segmented";
export { TimePicker } from "./primitives/time-picker/TimePicker";
export { Toggle } from "./primitives/toggle/Toggle";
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

// 数据展示：布局、键值行、统计格、空态、排序。
export { Inset } from "./primitives/inset/Inset";
export { Row, type RowSize, type RowTone } from "./primitives/row/Row";
export { SectionTitle } from "./primitives/section-title/SectionTitle";
export { GridCell, type GridCellTone } from "./primitives/grid-cell/GridCell";
export { Stat, type StatSize, type StatTone, type StatVariant } from "./primitives/stat/Stat";
export {
  IconHero,
  type IconHeroSize,
  type IconHeroTone,
} from "./primitives/icon-hero/IconHero";
export { KeyedFadeIn } from "./primitives/keyed-fade-in/KeyedFadeIn";
export { CardButton, type CardButtonSize, type CardButtonTone } from "./primitives/card-button/CardButton";
export { ListEmpty } from "./primitives/list-empty/ListEmpty";
export { SortControl } from "./primitives/sort-control/SortControl";
export { SortHeader, type SortHeaderSize } from "./primitives/sort-header/SortHeader";
export type { SortDirection } from "./primitives/sort-control/sortDirection";

// 地址 / 地址可视化 / 二维码。
export { CopyableAddress } from "./primitives/copyable-address/CopyableAddress";
export { checksumAddress, shortAddress } from "./primitives/copyable-address/addressFormat";
export { Blockie } from "./primitives/blockie/Blockie";
export { QrCard, type QrCardSize } from "./primitives/qr-card/QrCard";

// 图表：面积曲线、迷你走势、scrub（拖动读数）视觉件 + 手势 + 命中数学。
export { AreaCurve } from "./primitives/area-curve/AreaCurve";
export {
  areaCurvePoints,
  pointsToAreaPath,
  pointsToPolyline,
  type CurvePoint,
} from "./primitives/area-curve/areaCurveMath";
export { Sparkline } from "./primitives/sparkline/Sparkline";
export {
  ScrubCrosshair,
  ScrubDot,
  ScrubReadout,
  ScrubTimestamp,
  type ScrubTrack,
  type ScrubTrackPoint,
} from "./primitives/chart-scrub-layer/ChartScrubLayer";
export { useChartScrubGesture } from "./primitives/chart-scrub-layer/useChartScrubGesture";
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
} from "./primitives/chart-scrub-layer/chartScrubMath";

// patterns：组合其他原语、仍零业务。
export { Field, type FieldProps, type FieldSize } from "./patterns/field/Field";
export { SearchField, type SearchFieldProps } from "./patterns/search-field/SearchField";
export {
  TextareaField,
  type TextareaFieldProps,
} from "./patterns/textarea-field/TextareaField";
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
export { HoldButton } from "./patterns/hold-button/HoldButton";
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

// 聊天组合件：只认结构类型，不 import 业务 context；卡片渲染由壳注册。
export { Bubble } from "./patterns/chat/Bubble";
export {
  CardSlot,
  ChatCardRegistryProvider,
  type ChatCardRegistry,
  type ChatCardRenderer,
} from "./patterns/chat/CardSlot";
export { ChatSurface } from "./patterns/chat/ChatSurface";
export { DateDivider } from "./patterns/chat/DateDivider";
export { dateDividerLabel } from "./patterns/chat/dateDividerLabel";
export { CHAT_MENU_ACTIONS, hasMenuActions } from "./patterns/chat/chatActions";
export { TriggerPicker, type TriggerPickerOption } from "./patterns/chat/TriggerPicker";
export {
  MessageActions,
  firstEmojiOf,
  type ChatMessageActionLabels,
} from "./patterns/chat/MessageActions";
export {
  MessageRow,
  type MessageRowLabels,
  type MessageRowProps,
} from "./patterns/chat/MessageRow";
export { ReactionBar } from "./patterns/chat/ReactionBar";
export { ReplyPreview, ReplyQuote } from "./patterns/chat/ReplyPreview";
export { RichText } from "./patterns/chat/RichText";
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
} from "./patterns/chat/chatTypes";
export {
  ChatComposer,
  type ChatComposerAttachment,
  type ChatComposerAttachmentAction,
  type ChatComposerProps,
} from "./patterns/chat-composer/ChatComposer";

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
export { FormScrollView } from "./infra/form-scroll-view/FormScrollView";
export {
  KEYBOARD_BOTTOM_OFFSET,
  type FormScrollViewProps,
  type FormScrollViewRef,
} from "./infra/form-scroll-view/formScrollViewProps";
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

// 底座：虚拟化列表、横滑页身、滑动动作、下拉刷新、剪贴板。
export { FlashList, type FlashListRef, type ListRenderItemInfo } from "./infra/flash-list/FlashList";
export { SwipePager } from "./infra/swipe-pager/SwipePager";
export {
  useSwipeTabsPager,
  type SwipeTabsPagerBinding,
} from "./infra/swipe-pager/useSwipeTabsPager";
export {
  isPageMounted,
  pageHeightAtPosition,
  pagerBoxHeight,
} from "./infra/swipe-pager/tabPagerMath";
export { SwipeActions, type SwipeAction } from "./infra/swipe-actions/SwipeActions";
export { PullRefreshControl } from "./infra/pull-refresh-control/PullRefreshControl";
export { useCopy, type CopyApi } from "./infra/use-copy/useCopy";
