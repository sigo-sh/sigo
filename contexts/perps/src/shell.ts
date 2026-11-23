/**
 * Perps context 的 `/shell` 门：壳（apps/web / apps/mobile）的 React-free 消费面
 * （无 React / zustand-react / web 栈，`arch-headless-purity` 机检，与 `/server` 同污染规格，ADR-0341 §1）。
 *
 * 消费方：
 * - 事件回调 / 命令式流程里的纯函数：拒单原文归一化与分类、改单计划器、持仓行动作决策、
 *   快捷下单票据构造、键入期逐键接纳谓词、TP/SL 百分比 → 数量回填、切活跃市场 / 预选方向写口。
 * - 壳非 React 模块的纯判据与 storage key（图表覆盖物选择器、disclaimer 确认存储）。
 * - 纯参数入、纯值出的投影与常量（参数来自壳本地 state / props / 别处取数，渲染期也直接调）：
 *   持仓行保证金视图 / 单元格、盘口价差与自挂单标记、Funding Comparison 单元格、快捷下单裁决、费率投影。
 *
 * 不收：需要订阅本 context 数据的读模型（走 `.` 门 hook，如 `usePerpTicker`）；Worker 实现（走 `/server`）；
 * 零消费者的名字（本门不是第二个胖包根）。
 */

// —— 写动作提交回调里的纯计划器 / 决策核 ——
/** inline 改单（一格编辑 → HL modify body：ready / noop / blocked）。 */
export { prepareOpenOrderModify } from "./application/order/modify/prepareOpenOrderModify";
/** 图表拖线改单（rawPrice → HL modify body：ready / noop / blocked）。 */
export { prepareChartOrderLineModify } from "./application/order/modify/chartOrderLineModify";
/** 持仓行动作（skip → 直接下发 vs 开弹窗）。 */
export { resolvePositionAction } from "./application/position/positionActions";
/** 快捷下单菜单点选 → 快捷票据。 */
export { createQuickOrderTicket } from "./application/order/ticket/quickOrder";

// —— 键入期逐键接纳谓词（输入框 onChange / correct 回调）——
export { acceptsOrderSizePercentInput } from "./application/order/ticket/OrderInputPolicy";
export { acceptsTpslAmountInput } from "./domain/calculators";
export { positionTpslCorrectRoeInput } from "./application/position/positionTpslLegView";
/** TP/SL 滑杆百分比 → 按 lot 规整的固定数量（onChange 回填）。 */
export { positionTpslFixedSizeFromPercent } from "./application/position/PositionTpsl";

// —— 壳非 React 模块的纯判据与 storage key ——
/** 图表覆盖物选择器：HL 原生 trailing stop 订单类型判据。 */
export { isTrailingStopOrderType } from "./domain/entities/Order";
/** HIP-3 Deployer Disclaimer 确认的本机 storage key（web 确认存储模块装配用）。 */
export { HIP3_DISCLAIMER_STORAGE_KEY } from "./application/market/Hip3BannerPreferenceStorage";

// —— 活跃市场写口 / 默认市场 / 预选下单方向 ——
/** 切活跃 perp 市场（`replace` 意图供壳的 URL 投影走 replace）；同币 no-op 由 store 中央等值 guard 兜。 */
export {
  DEFAULT_PERP_COIN,
  selectMarket as selectPerpMarket,
} from "./application/market/activeMarketStore";
export { presetOrderSide } from "./application/order/ticket/presetOrderSide";

// —— 市场身份 / 盘口 / funding 展示投影 ——
export { perpBaseSymbol, perpHeaderName, MIN_NOTIONAL_USDC } from "./domain/entities/PerpMarket";
export { projectPerpsSpread } from "./domain/entities/PerpsSpread";
export { perpsOwnOrderMarkers } from "./application/market-data/projectPerpsOwnOrderBookLevels";
export { formatFundingCountdown } from "./application/format/formatFundingCountdown";
export { deployerDocsUrlOf, HL_TERMS_OF_USE_URL } from "./domain/value-objects/deployerDocsUrl";
export {
  FUNDING_COMPARISON_OPTIONS,
  fundingComparisonArbCell,
  fundingComparisonRateCell,
  projectFundingComparisonTableRows,
} from "./application/funding-comparison/fundingComparisonReadModels";

// —— 下单 / 平仓 / 费率投影 ——
export {
  resolveTrailingRetracement,
  TRAILING_RETRACEMENT_INPUT_RULES,
} from "./domain/calculators/trailingStop";
export { isBuy } from "./domain/calculators/orderDraftSelectors";
export { assessMarginModeSwitch } from "./application/margin/tradingModePolicy";
export { resolveQuickOrderSelection } from "./application/order/ticket/quickOrder";
export { resolveQuickOrderVerdicts } from "./application/order/quickOrderVerdicts";
export { projectUserFeeReadModel } from "./application/fees/userFeeReadModel";
export { calculateMakerVolumeShare } from "./domain/calculators/makerVolumeShare";

// —— 持仓行 / 挂单行投影 ——
export {
  positionFundingCells,
  positionMarginView,
  positionShareSnapshotOf,
} from "./application/position/positionReadModels";
export { pnlCellDisplay } from "./application/position/positionCellSelectors";
export {
  getPositionTpslSummary,
  toFixedPositionTpslCancelSpecs,
} from "./application/position/positionTpslSelectors";
export { positionTpslFixedSizeToPercent } from "./application/position/PositionTpsl";
export { toCancelSpecs } from "./application/order/modify/openOrdersSelectors";
export { findChartOrderLineModifyReplacement } from "./application/order/modify/chartOrderLineModify";

// —— 下单回执 / 拒单原文 → 本地化文案（两壳共用文案表，ADR-0331 §1；纯 `(…, i18n)` 函数，回调 / helper 里直接调）——
export { formatOrderFeedback } from "./headless/feedback/orderFeedbackText";
export { formatCloseAllFeedback } from "./headless/feedback/closeAllFeedbackText";
export { formatMarginAdjustFeedback } from "./headless/feedback/marginAdjustFeedbackText";
export { formatTradingModeFeedback } from "./headless/feedback/tradingModeFeedbackText";

// —— Chase 最大追价距离草稿：偏好先建、再按 side / bbo 绑成草稿（纯函数，渲染期可调）——
export { bindChaseBoundaryDraft } from "./headless/hooks/chase/chaseBoundaryDraft";

// —— 滑块几何 ↔ 业务值（杠杆 / TP-SL ROE）与 TWAP 进度（两壳共用公式，ADR-0331 §4）——
export {
  leverageFromSliderPercent,
  leverageSliderPercent,
  roeFromSliderPercent,
  roeSliderPercent,
} from "./domain/calculators/progress/sliderPercent";
export { twapProgress } from "./domain/calculators/progress/twapProgress";

export { marketTickerCardFields } from "./domain/entities/tickerCardFields";
export type { MarketTickerCardFields } from "./domain/entities/tickerCardFields";
