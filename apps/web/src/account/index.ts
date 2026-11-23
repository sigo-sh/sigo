// apps/web 的 Account 集成门面（ADR-0049）。
//
// 本门只发布 web 壳渲染器、Lingui 文案与 viem 接线。
// 平台中立的身份、签名、门控、Enable Trading 与写意图 hooks/providers 全部由
// `@sigla/account` `.` 门直接发布，两壳共同消费；这里禁止为它们保留 re-export 残桩。

// Polygon(137) 写能力 seam：master wallet → viem WalletClient（+ users 会话 Bearer）。
// prediction 的两条写路径（Enable Trading 门 / 提现弹窗）共用，见 ADR-0082 决策 17。
export { usePolygonWalletClient } from "./usePolygonWalletClient";
export type { PolygonWalletAccess } from "./usePolygonWalletClient";

export { walletErrorMessages } from "./walletErrorMessages";

// Enable Trading 合并签名编排唯一真源（下单门 + 账户面 popover 复用）
export { enableTradingButtonLabel } from "./enableTradingButtonLabel";

// Enable Trading 说明窗（签名前透明度开示；全壳只由 TradingWriteIntentProvider 挂一个宿主）
export { EnableTradingExplainer } from "./components/EnableTradingExplainer";
export type { EnableTradingExplainerProps } from "./components/EnableTradingExplainer";

// Account 状态 UI（Header popover / settings sections）
export { AccountPopover } from "./components/account-popover";
export type { AccountPopoverSlots } from "./components/account-popover/AccountPopoverSlots";
export { LoginDialogHost } from "./components/account-popover/CTAConnect";
// 配对手机腿（ADR-0207）：等待手机确认弹窗、续期 / 退出提示。
export { PhoneApprovalDialogHost } from "./components/paired-phone/PhoneApprovalDialogHost";
export { PairedSessionNotices } from "./components/paired-phone/PairedSessionNotices";
export { BuilderFeeSection } from "./components/settings/BuilderFeeSection";
export { WalletSection } from "./components/settings/WalletSection";
export { OnboardingGateCTA } from "./components/OnboardingGateCTA";

// 共享账户活动表（持仓 / 挂单 / 历史 / 余额）：调用方注入被观察地址、行数据与配置（可写 / 只读、
// tab 集合、每 tab 右侧控件）。Trade / Portfolio 走 OwnAccountActivityView（当前账户 + 可写）。
export { AccountActivityView } from "./components/account-activity/AccountActivityView";
export type { AccountActivityViewProps } from "./components/account-activity/AccountActivityView";
export { OwnAccountActivityView } from "./components/account-activity/OwnAccountActivityView";
export type {
  AccountActivityConfig,
  AccountActivityKind,
  AccountActivityMode,
  AccountActivityTabConfig,
} from "./components/account-activity/accountActivityConfig";
export { useAccountActivityViewState } from "./components/account-activity/useAccountActivityViewState";
export type { AccountActivityViewState } from "./components/account-activity/useAccountActivityViewState";
export type { AccountActivityData } from "./components/account-activity/accountActivityData";
export type { AccountActivityExtraTab } from "./components/account-activity/panel/AccountActivityPanel";
export { AccountActivityTable } from "./components/account-activity/AccountActivityTable";
export { AccountActivityEmptyRows } from "./components/account-activity/panel/AccountActivityEmptyRows";
export { AccountActivityInset } from "./components/account-activity/panel/AccountActivityInset";
export { PanelLoading } from "./components/account-activity/PanelLoading";
// 不截断窗口的长流水表分批挂载（vault 详情 Deposits and Withdrawals，SIGLA-1308）。
export {
  PROGRESSIVE_ROWS_PAGE,
  useProgressiveRows,
} from "./components/account-activity/panel/useProgressiveRows";
// 历史表分页 + 单列排序表头 + CSV 下载原语（Portfolio View All，SIGLA-1248/SIGLA-1287）：
// Portfolio 独有 tab（Interest / Deposits & Withdrawals）复用同一套，不再各自重写。
export { ACCOUNT_ACTIVITY_HISTORY_PAGE_SIZE } from "./components/account-activity/accountActivityConfig";
export { sortableTableHeader } from "./components/account-activity/buildSortableTableHeader";
export { AccountHistoryPager } from "./components/account-activity/panel/AccountHistoryPager";
export { usePagedRows } from "./components/account-activity/panel/usePagedRows";
export {
  downloadHistoryCsv,
  historyCsvFileName,
} from "./components/account-activity/panel/accountHistoryCsv";

// Hide Balances 打码入口（ADR-0137）：金额投影经 useMaskBalances 取开关（他人账户数据由共享表包 ForeignAccountScope）。
export { useMaskBalances } from "./balance-privacy/useMaskBalances";

// Core↔EVM 转账弹窗（EVM Transfer）：余额行 Transfer 与 Portfolio 顶栏「EVM ⇄ Core」共用。
export { CoreEvmTransferDialog } from "./components/account-activity/spot/CoreEvmTransferDialog";
export { CoreEvmTransferFlowHost } from "./components/account-activity/spot/CoreEvmTransferFlowHost";
export type { CoreEvmTransferAssetOption } from "./components/account-activity/spot/coreEvmTransferAssetOptions";
export { usdcValueForDirection } from "./components/account-activity/spot/coreEvmTransferAssetOptions";

// 账户类型（Unified / Portfolio Margin / Manual）切换弹窗：交易页下单区与 Portfolio 头部共用。
export { AccountTypeDialog } from "./components/account-type/AccountTypeDialog";

// Trade / Portfolio 跨页复用的持仓写动作渲染与壳侧反馈绑定。
export { CloseAllDialog } from "./components/position-actions/CloseAllDialog";
export { MarginAdjustDialog } from "./components/position-actions/MarginAdjustDialog";
export { PositionDialogHeader } from "./components/position-actions/PositionDialogHeader";

// outcome Convert 对话框（Split/Merge）与它的数字输入井：Trade 页下单区与 Outcomes 持仓表行内
// Convert 入口共用（SIGLA-1453，原住 pages/trade/outcome/，随行内平仓需求上提到本桶）。
export { OutcomeConvertDialog } from "./components/account-activity/panel/outcome-positions/OutcomeConvertDialog";
export { OutcomeNumberInput } from "./components/account-activity/panel/outcome-positions/OutcomeNumberInput";
export type { OutcomeNumberInputProps } from "./components/account-activity/panel/outcome-positions/OutcomeNumberInput";

// HL Borrow/Lend 弹窗共享件（Earn 页 + Trade 页 spot 行）：同一 Repay 弹窗、拒单文案与提交反馈（数量格式在 `@sigla/lending`）。
export { RepayDialog } from "./components/lending/RepayDialog";
export { PortfolioMarginRepayDialog } from "./components/lending/PortfolioMarginRepayDialog";
export { LendingActionFeedback } from "./components/lending/LendingActionFeedback";
export { useLendingDialogSubmit } from "./components/lending/useLendingDialogSubmit";

// 资料 / 用户名编辑（Settings 与公开页 /users/$userId 共用，SIGLA-1921）。
export { ProfileDialog } from "./components/profile/ProfileDialog";
export { FavoriteSyncTools } from "./components/profile/FavoriteSyncTools";
export { PublicUserAvatar } from "./components/profile/PublicUserAvatar";
// 匿名交易员头像：无头像源时按地址哈希取主题色渐变（交易员页 / ⌘K 交易员行共用）。
export { AnonymousTraderAvatar } from "./components/profile/AnonymousTraderAvatar";
