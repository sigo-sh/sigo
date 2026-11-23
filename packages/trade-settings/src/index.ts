// @sigla/trade-settings — 交易页用户偏好（设置/布局抽屉）的 Published Language。
// `.` = 平台中立 headless（store + 行为 hook + 类型）；两壳同源（apps/mobile 复用 skip 开关等）。
// web 专属 JSX（设置入口 / 主题应用 hook）在 `/web` 子路径，防 mobile 连带打包 web UI
// （横向包合法保留 `.`+`/web` 双门——ADR-0049 明确将横向 packages 排除在 feature-context 纯 headless 收敛之外）。
export { HOLD_TO_CLOSE_ALL_MS, useHoldToConfirm } from "./hold-to-confirm/useHoldToConfirm";
export type { HoldToConfirm, UseHoldToConfirmOptions } from "./hold-to-confirm/useHoldToConfirm";
export {
  configureTradeSettingsStorage,
  maxSlippageBpsSnapshot,
  setAnimateOrderBook,
  orderPanelPreferencesSnapshot,
  setBackgroundFillNotificationsEnabled,
  setConfirmBeforeOrder,
  setColorPreference,
  setDisplayVerboseErrors,
  setMaxSlippageBps,
  resetNumberFormat,
  resetTradeLayout,
  setNumberFormat,
  startNumberFormatBridge,
  setHideBalances,
  setHoldToCloseAll,
  setMarketPanelLayout,
  setMarketPanelTab,
  setCompactTradeTab,
  setOrderEntryMode,
  setOrderSizeUnit,
  setOrderPanelPreferences,
  setPositionSizeUnit,
  subscribeOrderPanelPreferences,
  setQuickOrderEnabled,
  setQuickOrderFloatingEnabled,
  setQuickOrderFloatingPosition,
  setQuickOrderPlusEnabled,
  setShowBuysAndSellsOnChart,
  setSkipMarketCloseConfirm,
  setSkipReverseConfirm,
  setSoundEnabled,
  setTradeLayoutPaneSize,
  setTransactionDelayProtection,
  startTransactionExpiryBridge,
  setUpTone,
  useAnimateOrderBook,
  useBackgroundFillNotificationsEnabled,
  useCandleColors,
  useConfirmBeforeOrder,
  useDisplayVerboseErrors,
  useHideBalances,
  useHoldToCloseAll,
  useLayoutSide,
  useMarketPanelLayout,
  useMarketPanelTab,
  useCompactTradeTab,
  useMaxSlippageBps,
  useNumberFormat,
  useOrderEntryMode,
  useOrderSizeUnit,
  usePositionSizeUnit,
  useQuickOrderPreferences,
  useShowBuysAndSellsOnChart,
  useSkipMarketCloseConfirm,
  useSkipReverseConfirm,
  useSoundEnabled,
  useTradeLayoutPaneSizes,
  useTradeSettingsHydrated,
  useTransactionDelayProtection,
  useColorPreference,
  useUpTone,
} from "./store/tradeSettingsStore";
export type {
  ColorPreference,
  LayoutSide,
  MarketPanelLayout,
  MarketPanelTab,
  CompactTradeTab,
  OrderEntryMode,
  OrderPanelPreferences,
  OrderPanelPreferencesListener,
  OrderSizeUnit,
  OrderTifPreference,
  OrderTypePreference,
  PositionSizeUnit,
  QuickOrderFloatingPosition,
  QuickOrderPreferences,
  SettingsTab,
  TpslAmountUnit,
  TradeLayoutPane,
  TradeLayoutPaneSizes,
  TradeSettingsStorage,
  UpTone,
} from "./store/tradeSettingsStore";
export {
  resolveFillTones,
  resolveTradeColorProperties,
  TRADE_PALETTES,
  tradeTextTonesTable,
} from "./colors";
export type {
  CandleColors,
  ColorTheme,
  TradeColorProperties,
  TradeTextTonesTable,
  TradeTones,
} from "./colors";
export {
  COLOR_PREFERENCES,
  LEGACY_COLOR_PREFERENCE_MIGRATION,
  UP_TONES,
} from "./store/tradeSettingsSchema";
export { BALANCE_MASK, maskBalance } from "./privacy/maskBalance";

export { CHASE_BROWSER_LIFECYCLE_WARNING } from "./hidden-warnings/hiddenWarnings";
export type { WarningIdentity } from "./hidden-warnings/hiddenWarnings";
export {
  hideWarning,
  restoreAllHiddenWarnings,
  useHideWarning,
  useIsWarningHidden,
} from "./hidden-warnings/useHiddenWarnings";
export { projectPresentationError } from "./presentation-error/presentationError";
export type { PresentationError } from "./presentation-error/presentationError";
export { usePresentationError } from "./presentation-error/usePresentationError";
