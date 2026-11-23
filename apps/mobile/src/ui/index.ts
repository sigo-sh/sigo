// 自建视觉原语层（mobile-ui-kit，ADR-0035）—— apps/mobile 唯一消费方，按 YAGNI 不建包。
// 业务屏从此消费原语，不再各自拼 View+Text+Pressable+样式。视觉 1:1 对照设计稿 ui.jsx；
// 主题是 light/dark 两档对称（ADR-0114/0118，单源 platform/theme/palette.ts），不是「纯 dark」。
// 第二个 RN 消费方出现再抽 packages/mobile-uikit（对称 web @sigla/uikit）。
//
// 五层目录（ADR-0185 决策 1）：每组件一个 kebab-case 文件夹（ADR-0062；组件 + 测试 + 可选纯数学模块），本文件是唯一公开入口，按层分节导出。
// 🔒 ui 之外只准 `import … from "<…>/ui"`（测试替身 / 取值器另走 `./testing`，仅测试文件可引），深 import 是 lint error（ADR-0185 决策 2，`mobile-ui-entry/no-deep-ui-import`）；缺导出就在下面对应层补一行。
// 归层判据：读数据 / 认路由 ⇒ 不进 ui/；带涨跌 / 币种 / 方向语义 ⇒ trading/；Provider、门、手势底座 ⇒ infra/；
// 否则按「是否组合其他原语」分 primitives/ 与 patterns/；token 消费面 ⇒ foundation/。

// ── foundation：token 消费面（圆角刻度 / 动效时长缓动 / 按钮高度档），不是组件
export { hitSlopFor } from "./foundation/hitTarget"; // 最小命中区 44（ADR-0203）：视觉小于 44 的可点件按边长补 hitSlop
export { capsule, capsuleShape, concentric, RAD } from "./foundation/radius"; // 圆角三类（ADR-0203）：容器 / 输入外壳取 `RAD` 具名档，固定高度控件 `capsule(h)` / `capsuleShape(h)`，嵌套块 `concentric(outer, inset)`
export { motionDurations, motionEasings } from "./foundation/motionTokens"; // 动画时长（ms）/ 缓动 token，新动画从这里取值，别写字面量
export { fixedColors } from "./foundation/fixedColors"; // 🔒 不随主题翻转的固定色单门（奖牌 / 网络圆点 / 币种品牌色 / 预测色板 / 分享卡色板）；hex 字面量只准住这里与生成的 palette，别处是 lint error（ADR-0185 决策 6）
export { supportsLiquidGlass, type PlatformInfo } from "./foundation/liquidGlass"; // Liquid Glass 可用判定（iOS 26+），传 RN `Platform`
export { ICON_SF_SYMBOLS, type IconName } from "./foundation/iconName"; // 🔒 图标单一映射源（Ionicons 名 → SF Symbols 4.2，ADR-0203 决策 8）：图标槽只收本表的键，新图标先在表里补一行
export { toneClass, type SignedTone, type TextTone } from "./foundation/toneClass"; // 🔒 tone → 文字色单门（neutral = text-3 弱化 · 不传 = 主文字色 / 遮罩态）；方向词汇 / 带符号数先经 platform/format/signedTone 的 trendTone / signTone 投成 tone，别再写 `? "text-long" : "text-short"`

// ── primitives：纯视觉、零业务、不组合其他原语
export { Button } from "./primitives/button/Button";
export { Icon } from "./primitives/icon/Icon"; // 🔒 图标单门：iOS SF Symbols（expo-symbols）· Android Ionicons，字形名走 IconName；全仓不直接 import @expo/vector-icons / expo-symbols
export { Card } from "./primitives/card/Card";
export {
  CardButton,
  type CardButtonSize,
  type CardButtonTone,
} from "./primitives/card-button/CardButton"; // 卡内动作按钮（md 卡底满宽动作行 / sm 卡头 Edit·Cancel），持仓 / 挂单 / 策略 / vault 卡共用
export { GridCell, type GridCellTone } from "./primitives/grid-cell/GridCell"; // 卡内 3 列数值网格的一格（标签 + 等宽值，值色走 tone）
export { SectionTitle } from "./primitives/section-title/SectionTitle";
export { MarketListEmpty } from "./primitives/market-list-empty/MarketListEmpty";
export { Segmented } from "./primitives/segmented/Segmented";
export { LineTabs } from "./primitives/line-tabs/LineTabs";
export {
  PillTabs,
  type PillTabsOverflow,
  type PillTabsRole,
  type PillTabsSize,
  type PillTabsVariant,
} from "./primitives/pill-tabs/PillTabs"; // 胶囊 tab 单门（填充式选中、无轨道底；solid 变体 = 每档实心底、选中反色；tab / radio 两种语义、fill 等分 / 包裹、可带 More 溢出档）；有轨道底走 Segmented，下划线走 LineTabs
export { useLineTabsIndicator } from "./primitives/line-tabs/useLineTabsIndicator"; // 跟手指示条 + scrollable 自动滚选；皮肤自备时复用它（LineTabs 内部也走这条）
export { Checkbox } from "./primitives/checkbox/Checkbox"; // 勾选方框（纯视觉，不带 Pressable/a11y）；全仓勾选样式的单一出处，别再手搓 18px 方块
export { Chip } from "./primitives/chip/Chip";
export { DropButton } from "./primitives/drop-button/DropButton"; // 下拉触发钮（32 高，文案 + ⌄）；Vaults / Staking 的筛选·排序入口单一出处，别再手搓
export { Tag, type TagTone } from "./primitives/tag/Tag";
export { SortControl } from "./primitives/sort-control/SortControl"; // 列表头「当前排序列名 + 升降箭头」（点名开 sheet 换列 · 点箭头翻向）；Leaderboard / Funding / Vaults 共用
export type { SortDirection } from "./primitives/sort-control/sortDirection"; // 排序方向（SortControl / SortHeader 共用）
export { SortHeader, type SortHeaderSize } from "./primitives/sort-header/SortHeader"; // 可排序列头一格（列名 + 排序指示，整格可点）；逐列切换的表头一律用它，别再手搓三角 / 箭头
export { Toggle } from "./primitives/toggle/Toggle";
export { GlassIconButton } from "./primitives/glass-icon-button/GlassIconButton"; // iOS 26+ 系统字形玻璃圆按钮（SF Symbol + glass / prominent），只用于控件与导航层；先判 supportsLiquidGlass
export { HeaderCapsuleButton } from "./primitives/header-capsule-button/HeaderCapsuleButton"; // 导航栏标题胶囊（对话头 bot 名、行情币对块）：44 高，iOS 26+ 可交互 Liquid Glass 按压反馈，旧系统 / Android 退无底 Pressable
export { GlassBackdrop, type GlassBackdropShape } from "./primitives/glass-backdrop/GlassBackdrop"; // 🔒 Liquid Glass 单门（iOS 26+，ADR-0203 决策 7）：只垫在控件与导航层底下，内容层不上、不叠玻璃；先 `supportsLiquidGlass(Platform)` 判可用，否则退回 bg-float
export { Row, type RowSize, type RowTone } from "./primitives/row/Row"; // 键值行单门（xs/sm/md/lg 四档 · tone · divider 顶边 · inset · chevron · 整行 / 标签可点）；标签在上数值在下走 Stat
export { Divider } from "./primitives/divider/Divider"; // 分隔线单门（横 / 竖，hair 色、读屏隐身）；键值行之间用 Row 的 divider，别再写 `h-px bg-hair`
export { IconHero, type IconHeroSize, type IconHeroTone } from "./primitives/icon-hero/IconHero"; // 头图单门（色底图标块 + 标题 + 正文竖排，tone short·long·info·neutral，sm/md/lg）：危险确认 / 只读说明 / 成功回执 / 登录占位；列表空态走 EmptyState
export { KeyedFadeIn } from "./primitives/keyed-fade-in/KeyedFadeIn"; // 按 key 换内容时整块淡入（Reanimated entering，无退场，SIGLA-922）
export { Spinner, type SpinnerTone } from "./primitives/spinner/Spinner"; // 🔒 转圈单门：全仓不留裸 ActivityIndicator；颜色按 tone 取主题色，按钮内转圈改传 Button / HoldButton 的 `loading`
export { Skeleton, SkeletonBlocks } from "./primitives/skeleton/Skeleton"; // 骨架色块（Reanimated 4 原生 CSS animation，零依赖，ADR-0150）；只在**就绪态版式确定**的面用，版式不确定就留 spinner
export { skeletonSlotKeys } from "./primitives/skeleton/skeletonSlotKeys"; // 骨架槽位 key 表（纯函数独立成模块：测试替身 ui 入口时可原样取真身）
export { FieldError } from "./primitives/field-error/FieldError"; // 输入框下 / 提交钮上的红字错误句单门（字段校验 / 提交失败 / 阻断说明），间距走 className 外边距
export { IconButton } from "./primitives/icon-button/IconButton";
export { Inset } from "./primitives/inset/Inset";
export { PercentSlider } from "./primitives/percent-slider/PercentSlider";
// 🔒 输入框三件，全仓不留裸 TextInput（sheet 内外同一套：原生 sheet 内避让归 SheetScrollView 登记的 scrollable，sheet 外归 FormScrollView）：
//    盒式（外框 + 浮动 label + 单位一体）用 Field，搜索（左放大镜 + 清除 ×）用 SearchField，只要输入本体用 Input。
//    别再手搓外框、别再写裸 TextInput。
export { Input, type InputProps } from "./primitives/input/Input"; // 输入本体（accessibilityLabel 必填，placeholder 色自带）
export { AreaCurve } from "./primitives/area-curve/AreaCurve";
// 图表 scrub（拖动读数）的共享视觉件 + 手势 + 命中数学（SIGLA-682）；概率图与资金费图两处消费
export {
  ScrubCrosshair,
  ScrubDot,
  ScrubReadout,
  ScrubTimestamp,
  type ScrubTrack,
} from "./primitives/chart-scrub-layer/ChartScrubLayer";
export { useChartScrubGesture } from "./primitives/chart-scrub-layer/useChartScrubGesture";
export {
  NO_HIT,
  nearestPointIndexByX,
  scrubValueAt,
  stackReadoutYByAnchor,
  type ScrubPlotBox,
  type ScrubPoint,
} from "./primitives/chart-scrub-layer/chartScrubMath";
export { Sparkline } from "./primitives/sparkline/Sparkline";
export { TimePicker } from "./primitives/time-picker/TimePicker"; // 紧凑时间选择器（iOS compact UIDatePicker · Android 胶囊 + 系统对话框，SIGLA-1677）
export { TradeIcon, type NavIconProps } from "./primitives/nav-icons/NavIcons"; // 交易面头部的「交易」图标（与底部导航同一份 path，tab bar 图标本身已转静态资源）
export { Blockie } from "./primitives/blockie/Blockie";
export { CopyableAddress } from "./primitives/copyable-address/CopyableAddress"; // 账户地址复制单门：完整 checksum 地址行（切换 sheet / 账户详情）
export { QrCard, type QrCardSize } from "./primitives/qr-card/QrCard"; // 二维码块单门（白底近黑码、读屏隐身，md App 内 · lg 分享卡 + 可选中心图标）；别再裸用 QRCodeStyled
export {
  PERCENT_NOTCHES,
  clampPercent,
  positionToPercent,
  snapToNotch,
} from "./primitives/percent-slider/percentSliderMath";
export {
  areaCurvePoints,
  pointsToAreaPath,
  pointsToPolyline,
  type CurvePoint,
} from "./primitives/area-curve/areaCurveMath";

// ── patterns：组合其他原语、仍零业务
export { HoldButton } from "./patterns/hold-button/HoldButton"; // 长按确认（防误触提交），计时走 @sigla/trade-settings useHoldToConfirm
export {
  SettingsRow,
  type SettingsRowMenu,
  type SettingsRowProps,
} from "./patterns/settings-row/SettingsRow"; // 设置行（值 / 箭头 / pull-down 菜单 / 控件；destructive 红字），SIGLA-1678 起挂 Menu 故归 patterns
export { SettingsGroup } from "./patterns/settings-group/SettingsGroup";
export { ChoiceSheet, type ChoiceOption } from "./patterns/choice-sheet/ChoiceSheet"; // 单选下沉 sheet 单门（Theme / Language / Size unit / TIF 共用）；fitToContents，**不自关**，关闭策略归容器
export { Menu, type MenuOption } from "./patterns/menu/Menu"; // pull-down 菜单（iOS SwiftUI Menu 当前档打勾 · Android 退化 ChoiceSheet，SIGLA-1677）
export { ContextMenu, type ContextMenuAction } from "./patterns/context-menu/ContextMenu"; // 长按上下文菜单（iOS SwiftUI ContextMenu 带 preview / destructive · Android 长按开动作 ChoiceSheet，SIGLA-1677）
export { ActionMenu, type ActionMenuAction } from "./patterns/action-menu/ActionMenu"; // 动作型 pull-down 菜单（iOS SwiftUI Menu + Button(systemImage) · Android 退化动作列表 ChoiceSheet，SIGLA-1955）
export { InfoSheet, type InfoSheetProps } from "./patterns/info-sheet/InfoSheet"; // 「图标点开→说明文字+Done」释义 sheet 单门（订单票据指标 / 账户摘要指标共用）
export { SwipeTabs, type SwipeTabSpec } from "./patterns/swipe-tabs/SwipeTabs"; // 横滑壳·内容自撑高版（LineTabs 头 + pager 身）；页内是虚拟化长列表的走 SwipePager
export { LoadMoreButton } from "./patterns/load-more-button/LoadMoreButton"; // 列表底「Load more · 剩余 N 条」；分页由用户点按触发，不再靠触底自动加载

// 统一聊天界面（ADR-0365 §4，SIG-246）：只依赖 `@sigla/chat-kernel`，不 import 任何 context；
// 卡片渲染器由壳按 kind 注册进 `CardSlot`，附件 / 编辑器 / 来源文案经插槽注入。
export { Bubble } from "./patterns/chat/Bubble";
export {
  CardSlot,
  ChatCardRegistryProvider,
  type ChatCardRegistry,
  type ChatCardRenderer,
} from "./patterns/chat/CardSlot";
export { ChatSurface } from "./patterns/chat/ChatSurface";
export { DateDivider } from "./patterns/chat/DateDivider";
export { TriggerPicker, type TriggerPickerOption } from "./patterns/chat/TriggerPicker";
export { MessageActions, type ChatMessageActionLabels } from "./patterns/chat/MessageActions";
export {
  MessageRow,
  type MessageRowLabels,
  type MessageRowProps,
} from "./patterns/chat/MessageRow";
export { ReactionBar } from "./patterns/chat/ReactionBar";
export { ReplyPreview, ReplyQuote } from "./patterns/chat/ReplyPreview";
export { RichText } from "./patterns/chat/RichText";
// 状态族（SIGLA-1595）：列表 / 区块 / sheet 的非就绪态只走这六件，别再在屏里手写「文字 + Retry」或骨架循环。
//   空态 / 文案式加载 / 读失败+重试 ⇒ StatePanel（fill 撑满给整屏级）· 零行会被误读成结论的终态失败 ⇒ ErrorCard
//   有内容但不全 / 不新 ⇒ DegradedNotice · 列表骨架 ⇒ SkeletonList · 重试交互单门 ⇒ RetryRow
//   版式未定的转圈加载（sheet 表单就绪前 / 整屏读中，可带一句说明）⇒ LoadingPanel（SIGLA-1596）
export { StatePanel } from "./patterns/state-panel/StatePanel";
export { ErrorCard } from "./patterns/error-card/ErrorCard";
export { DegradedNotice } from "./patterns/degraded-notice/DegradedNotice";
export { RetryRow, type RetryRowProps } from "./patterns/retry-row/RetryRow";
export { LoadingPanel } from "./patterns/loading-panel/LoadingPanel";
export { SkeletonList, type SkeletonSlot } from "./patterns/skeleton-list/SkeletonList";
export { EmptyState, type EmptyStateAction } from "./patterns/empty-state/EmptyState"; // 列表空态（稿 `Empty`：IconHero neutral 头图 + 上下 64 留白；可选 title / action = ContentUnavailableView 形态）；面板高度受限处仍用一行灰字
export { Callout, type CalloutAction, type CalloutTone } from "./patterns/callout/Callout"; // 带底色提示框单门（风险披露 / 阻断说明 / 不可用说明，tone short·warning·info·neutral；底行可挂 action 小钮）；输入框下一行红字走 FieldError
export { BottomActionBar } from "./patterns/bottom-action-bar/BottomActionBar"; // 屏底吸附操作栏单门（hairline 顶边 + 安全区，split 横排等分 / stack 竖排）；别再手写 `border-t … paddingBottom: insets.bottom + 12`
export { BackButton } from "./patterns/back-button/BackButton"; // 页头之外的统一返回键（iOS 26+ 系统字形玻璃圆 / 旧系统与 Android 36×36 直箭头），别再各自拼 IconButton
export { Header } from "./patterns/header/Header"; // 原生导航栏的声明式配置件（标题 / titleView / 左右槽；返回键归系统；iOS 26+ 透明玻璃头），只放 Stack 屏
export { SheetHeader, type SheetHeaderAction } from "./patterns/sheet-header/SheetHeader"; // 单页 sheet 顶栏：标题居中，关闭 ✕ 在左，确认 ✓ 在右（iOS 26+ 为玻璃圆）；onBack 占左位时不再画关闭
export { Field } from "./patterns/field/Field"; // 盒式输入框（浮动 label + 单位一体，md/sm/ticket/auth 四档；勿再手搓外框）
export type { FieldProps, FieldSize } from "./patterns/field/Field";
export { SearchField } from "./patterns/search-field/SearchField"; // 搜索框（左放大镜 + 有值时清除 ×，ADR-0136 决策 4）
export type { SearchFieldProps } from "./patterns/search-field/SearchField";
export { TextareaField } from "./patterns/textarea-field/TextareaField"; // 多行盒式输入（label 在框上方 + 可选字数计）；Field 是定高单行盒装不下说明文字
export type { TextareaFieldProps } from "./patterns/textarea-field/TextareaField";
export { ChatComposer } from "./patterns/chat-composer/ChatComposer"; // 聊天输入栏（float 浮起胶囊 + 框内圆形发送 / 框外停止，placeholder 兼读屏名；chat 屏型底部浮在列表上）
export type {
  ChatComposerProps,
  ChatComposerAttachment,
  ChatComposerAttachmentAction,
} from "./patterns/chat-composer/ChatComposer";

// ── trading：带涨跌 / 币种 / 方向语义，但只认 props、不读数据
export { ArrowPair } from "./trading/arrow-pair/ArrowPair"; // 涨跌方向箭头对（Preferences 入口行 · Colors 屏 Direction 选项共用，SIGLA-803）
export { CandlePreview } from "./trading/candle-preview/CandlePreview"; // 配色预览蜡烛图（静态示例数据，Colors 屏专用，SIGLA-803）
export { ChangeBadge, type ChangeBadgeTone } from "./trading/change-badge/ChangeBadge"; // 行情列表行尾涨跌幅徽标（涨跌淡底 + min 宽对齐）；只着色不套底的涨跌文字别用它
export { Coin } from "./trading/coin/Coin";
export { ChatAssetCard } from "./trading/chat-asset-card/ChatAssetCard"; // 聊天里的资产卡（bot 工具结果的持仓 / 挂单 / 行情行，气泡外全宽排）
export { SignedText, type SignedTextSize } from "./trading/signed-text/SignedText"; // 带符号着色数（盈亏 / 涨跌 / 资金费，tone + 可选 masked 遮罩去色）；套淡底徽标走 ChangeBadge
export { SideToggle } from "./trading/side-toggle/SideToggle"; // 买卖方向草稿切换（涨跌语义色；勿用中性 Segmented 表达交易方向）
export { Stat, type StatTone } from "./trading/stat/Stat"; // 统计格（标签在上数值在下，sm/md/lg/xl/2xl 五档、variant plain·card / tone / mono / align / trailing）；左标签右数值的键值行走 Row

// ── infra：底座与门（原生 sheet、FlashList 门、pager、下拉刷新、剪贴板单门、表单滚动容器）
export {
  FlashList,
  type FlashListRef,
  type ListRenderItemInfo,
} from "./infra/flash-list/FlashList"; // 虚拟化列表原语（ADR-0124）；新写列表一律用它，裸 RN 列表存量已归零并上 ESLint 闸（SIGLA-665，block 12b/12c）。remap 注册挂在该模块上，别绕开直接 import @shopify/flash-list（同为闸）
export { SwipePager } from "./infra/swipe-pager/SwipePager"; // 横滑页身·填满父高版（不画 tab 头，调用方自备）；页内可放虚拟化长列表
export {
  useSwipeTabsPager,
  type SwipeTabsPagerBinding,
} from "./infra/swipe-pager/useSwipeTabsPager"; // 两种版式共用的 pager 接线（点击↔横滑双向、分数 tab 位）；initialPage 归各 pager 组件自己取
export { SwipeActions, type SwipeAction } from "./infra/swipe-actions/SwipeActions"; // 列表行左滑露出的动作键（Mute / Delete 一类，tone info · short；RNGH ReanimatedSwipeable），主路径动作别只藏在这里
export { PullRefreshControl } from "./infra/pull-refresh-control/PullRefreshControl"; // 下拉刷新（`refreshing` 必须由真实 query 的 isRefetching 驱动）；WS 驱动的屏与 sheet 内列表勿用
export { Sheet, type SheetProps, type SheetSize } from "./infra/sheet/Sheet"; // 功能自持原生 sheet（TrueSheet，ADR-0233）：功能内 `const s = useSheet<T>()` + 就地 `<Sheet controller={s}>`，`await s.present()` 得结果（confirmed / cancelled / failed / declined 恰好一次，关闭完成后结算）；body 里再声明的 Sheet 叠放
export { useSheet, useSheetWith, type SubjectSheet } from "./infra/sheet/useSheet";
export { useSheetBodyAlive } from "./infra/sheet/useSheetBodyAlive"; // body 本次呈现是否仍在场（关闭即卸载）：长请求结果回来时，仍在场 ⇒ 内联 + 请持有者关；已关 ⇒ 只剩 toast、别去关重开的那一次。这是「是否已卸载」ref 的唯一许可出口
export type { SheetController, SheetOutcome } from "./infra/sheet/sheetSession";
export { SheetScrollView } from "./infra/sheet/SheetScrollView"; // 原生 sheet 内短内容 / 表单 / 短列表的唯一滚动容器（登记为原生 scrollable：嵌套滚动、auto 高度、键盘滚到输入框）；sheet 外即普通 ScrollView
export { SheetFlashList } from "./infra/sheet/SheetFlashList"; // 原生 sheet 内虚拟化长列表门，配 `<Sheet size="large">`
export {
  dismissAllSheets,
  isSheetOpen,
  subscribeSheetIdle,
  useIsSheetOpen,
  useIsSheetOccludingScreen,
} from "./infra/sheet-presence/sheetPresence"; // 全部原生 sheet 的观察信号：在场 / 全部关闭 / 按实际位置盖满（ADR-0148）；不承载内容。`dismissAllSheets` = 整栈收起（账户切换等离场横切）
export { sheetBodyListMaxHeight } from "./infra/sheet/nativeSheetMetrics"; // content 档 sheet 内列表封顶高（屏高 70%），配 SheetScrollView 的 maxHeight
export { FormScrollView } from "./infra/form-scroll-view/FormScrollView"; // sheet 外全屏表单的滚动容器（iOS 原生键盘 inset · Android keyboard-controller，SIGLA-2153）；sheet 内勿用
export {
  KEYBOARD_BOTTOM_OFFSET,
  type FormScrollViewRef,
} from "./infra/form-scroll-view/formScrollViewProps"; // FormScrollView 两端共用契约：呼吸位常量 + ref 类型
export { useLongPressCopyAddress } from "./infra/use-long-press-copy-address/useLongPressCopyAddress"; // 身份块 / 账户行长按快捷复制地址（toast 带短地址）
export {
  useConfirmDestructive,
  type ConfirmDestructiveRequest,
} from "./infra/confirm-destructive/useConfirmDestructive"; // 不可撤销动作的确认门（iOS 系统 action sheet：说明 + 红色确认 + 独立 Cancel · Android 系统 Alert），删除类确认别在屏里手搓
export { useCopy } from "./infra/use-copy/useCopy"; // 复制到剪贴板单门（按值记的限时已复制态 + 失败报错），别再各自拼 Clipboard + setTimeout
export { ContentScrollAnchor } from "./infra/content-scroll-anchor/ContentScrollAnchor"; // 屏的主滚动容器锚：直接包住 ScrollView / FlashList，iOS 把它登记给原生导航栏；`Header large` 的屏必须用，否则大标题不随滚动折叠（SIGLA-1721）
export { DrawerEdgeHost } from "./infra/drawer-edge/DrawerEdgeHost"; // 全局抽屉的左边缘手势门（iOS 原生识别器：左缘 20pt 起手 + 横向右移，子树内 pan 都等它失败；Android 直通）。只包 tab 容器一处，`onEdgePan` 必须是 worklet（SIGLA-2352）
export type { DrawerEdgePanEvent } from "./infra/drawer-edge/drawerEdgeHostProps";
export { Screen } from "./infra/screen/Screen"; // 屏根容器：声明 plain / grouped 屏型并下发作用域（ADR-0195），屏组件一律用它做根，不再自写 bg-background；透明原生头下默认整屏让开栏高，`underHeader` = 内容从玻璃底板下滚过
export { PUSH_HEADER_BASE_OPTIONS, useHeaderOverlap } from "./infra/screen/headerOverlap"; // 原生头还盖着子树顶部的高度（不透明头 / Screen 已让开 = 0），自己量顶距的件用；push 屏首帧即开原生头的基础 options
export type { ScreenSurface } from "../platform/theme/palette";
