// @sigla/perps/server —— 本 context 的**服务端消费面**（SIGLA-1651；先例 `@sigla/prediction/server`，
// ADR-0083 D4 / ADR-0049 Addendum 2026-07-25）。
//
// 与 `.` 门分的是**不同的轴**：`.` 分「平台 UI 轴」（平台中立 headless Published Language，两壳共同消费），
// 本门分「**运行时目标轴**」——消费方是 Worker（`apps/bot` 研究 tool 与条件评估器），只要 HL `/info`
// 读 repository（构造时注入 `InfoClient`）+ 与 App 同一份的 domain 公式，不要 hooks / store。
//
// 存在理由：`.` 门 barrel 会把 `headless/hooks/*` + react + zustand 拖进 Worker bundle（prediction 实测
// 33KB 误入）。门后闭包由 `arch-headless-purity`（连 react 一起禁）与 `tooling/server-gate-probe` 的
// bundle 闸（产物不含 react / zustand）两道机器守。
//
// 出口纪律：
// - **index = 真实消费面**，只导出 SIGLA-1649 tool 清单与条件评估器真会用到的符号；
// - 门后模块的 kernel 依赖走 `@sigla/shared-kernel/server`，不走根 barrel（根 barrel 带客户端 zustand store）；
// - 这里只是**再导出**，文件不挪动，`.` 门照旧发布它们给壳。

// —— HL `/info` 读 repository：metaAndAssetCtxs / clearinghouseState / frontendOpenOrders /
//    userFillsByTime / userFunding / fundingHistory / l2Book / candleSnapshot / activeAssetData /
//    historicalOrders / orderStatus / twapHistory / userTwapSliceFills ——
export { PerpsInfoRepository } from "./infrastructure/PerpsInfoRepository";
/** 主 perp DEX 的订单 / TWAP 一次性读（bot `hl__get_orders` / `hl__get_trade_history`，SIGLA-1823）。 */
export { PerpsAccountActivityRepository } from "./infrastructure/PerpsAccountActivityRepository";
export type { L2BookSnapshot } from "./infrastructure/realtime/perpsChannels";
export type {
  HistoricalOrderEntry,
  OpenOrder,
  TwapHistoryEntry,
  UserFill,
  UserFunding,
} from "./domain/entities/AccountDto";
export type { AssetCtx } from "./domain/entities/AssetCtx";
/** 主 DEX 下单元数据 + 当帧 mark（bot 写管线报价，SIGLA-1832）。 */
export type { PerpOrderMarket } from "./domain/entities/PerpOrderMarket";
export type { MarketFundingRate } from "./domain/entities/MarketFundingHistory";
export type { PerpsDexAccountRisk } from "./domain/entities/PerpsAccountRiskSlice";
/** 逐方向 Available / Max（HL `activeAssetData`，bot `hl__get_market` 的 `you`）。 */
export type { TradeCapacity } from "./domain/entities/TradeCapacity";

// —— domain 公式（研究 tool 与条件评估器共用，与 App 同一份）——
/** 强平距离 `|mark − liq| ÷ mark`（条件 `liquidation_distance` / tool `liqDistancePct`）。 */
export {
  calcLiquidationDistance,
  calcLiquidationPrice,
} from "./domain/calculators/LiquidationCalculator";
/** 逐仓加 / 减保证金的强平价位移（bot `hl__adjust_isolated_margin` 闸，SIGLA-1838；与 App 逐仓调保证金预览同一份公式）。 */
export { calcMaintenanceMarginRate } from "./domain/calculators/MMRCalculator";
/**
 * `apps/strategy` 回测的资金费与强平（SIGLA-1874；与 App 同一份）：`meta.marginTables` 解分档、指定档上的维持保证金
 * （强平价逐档试解用）、资金费付款（用户视角，正 = 应付）。
 */
export { buildMarginTiers, calcMaintenanceMarginAtTier } from "./domain/calculators/MMRCalculator";
export type { HlMarginTables, MarginTier } from "./domain/calculators/MMRCalculator";
export { calcFundingPayment } from "./domain/calculators/FundingCalculator";
/**
 * funding 周期换算（与 Funding Comparison 页同一条路径）：wire 费率按结算周期化成小时费率
 * （HL 主 DEX `metaAndAssetCtxs.funding` 每小时结算，周期 = 1），再按 `"year"` ×8760 年化。
 */
export {
  hourlyFundingRate,
  periodFundingRate,
} from "./domain/calculators/FundingComparisonCalculator";
export type { FundingTimeHorizon } from "./domain/calculators/FundingComparisonCalculator";

// —— SIGLA-1657 研究 tool 的其余公式（与 App 同一份；门后模块只吃 `@sigla/shared-kernel/server`）——
/** 行情读模型：24h 涨跌（Mark vs prevDayPx）、OI 名义价值。 */
export { tickerFromAssetCtx } from "./domain/entities/Ticker";
export type { Ticker } from "./domain/entities/Ticker";
/** 持仓表同口径：未实现盈亏 = szi × (mark − entry)，ROE = 未实现 ÷ 初始保证金（`MarginService.viewForPosition`）。 */
export { calcReturnOnEquity, calcUnrealizedPnL } from "./domain/calculators/PnLCalculator";
export { calcInitialMargin } from "./domain/calculators/IMCalculator";
/** BBO 价差（盘口中缝同口径，分母 = (bid + ask) / 2）。 */
export { projectPerpsBbo, projectPerpsSpread } from "./domain/entities/PerpsSpread";
/** 市场资金费率历史区间统计（24h / 7d）。 */
export { summarizeMarketFundingRates } from "./domain/entities/MarketFundingHistory";
export type { MarketFundingRateStats } from "./domain/entities/MarketFundingHistory";
/** 复盘：时间窗成交 + 资金费按币聚合。 */
export { summarizeTradesByCoin, totalTradeSummary } from "./domain/calculators/tradeHistorySummary";
/** 主 perp DEX 判定（HIP-3 的 `dex:COIN` 不在内）：研究 tool 只覆盖主 DEX。 */
export { isMainDexPerpCoin } from "./domain/entities/mainDexPerpCoin";

// —— SIGLA-1832 bot 写管线：HL 拒单原文 → 结构化原因（与 App 下单反馈同一份分类，纯函数）——
export { classifyReject } from "@sigla/trading-kernel/server";
export type { RejectReason } from "@sigla/trading-kernel/server";

// —— SIGLA-1837 bot `hl__set_position_tpsl`：trailing 回撤的 wire 成型（`"2.0000%"` / 价差裸串），与 App trailing 下单同一份 ——
export { trailingRetracementWire } from "./domain/calculators/trailingStop";
export type { TrailingRetracement } from "./domain/value-objects/trailingStop";

// —— 其它 context 的非 React 代码（portfolio vault 账户活动行）：与 App 同一份读模型实体与 DTO 工厂 ——
/** 账户摘要 / 持仓读模型实体（vault 持仓装成 perps `Position`，消费方经 `.` 门保证金视图 hook 重算）。 */
export { AccountSummary } from "./domain/entities/AccountSummary";
export { Position } from "./domain/entities/Position";
/** 可见持仓投影（表格行、tab 徽标与 Close All 同一份）。 */
export { projectVisiblePositions } from "./application/position/positionsSelectors";
/** DTO → 读模型工厂（TP/SL 腿分类、TWAP 均价等口径归 perps）。 */
export { orderFromOpenOrder } from "./domain/entities/Order";
export { fillFromUserFill } from "./domain/entities/Fill";
export { fundingEventFromDto } from "./domain/entities/FundingEvent";
export { historicalOrderFromEntry } from "./domain/entities/HistoricalOrder";
export { twapOrderFromActive, twapOrderFromHistoryEntry } from "./domain/entities/TwapOrder";

/** 持仓行保证金视图（portfolio 持仓行与 perps 持仓表同一份 `MarginService` 口径）。 */
export { positionMarginView } from "./application/position/positionMarginView";
export type { PositionMarginViewSource } from "./application/position/positionMarginView";
