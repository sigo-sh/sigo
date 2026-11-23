// @sigla/spot/server —— 本 context 的**服务端消费面**（SIGLA-1651；先例 `@sigla/prediction/server`，
// ADR-0083 D4 / ADR-0049 Addendum 2026-07-25）。
//
// 与 `.` 门分的是**不同的轴**：`.` 分「平台 UI 轴」（两壳共同消费的 headless Published Language），
// 本门分「**运行时目标轴**」——消费方是 Worker（`apps/bot` 账户总览 tool），只要 spot 余额读
// repository（构造时注入 `InfoClient`）+ 喂 portfolio 账户模式汇总的 USDC 估值 VO。
//
// 出口纪律同 perps / prediction 的 `/server` 门：禁 React 与 zustand（`arch-headless-purity` +
// `tooling/server-gate-probe` bundle 闸），index 只导出真有服务端消费方的符号，门后 kernel 依赖走
// `@sigla/shared-kernel/server`。这里只是**再导出**，文件不挪动。

// —— spot 余额读（HL `spotClearinghouseState`）——
export { SpotAccountRepository } from "./infrastructure/SpotAccountRepository";
export { SpotAccountState } from "./domain/account/SpotAccountState";
// —— 余额实体 + PnL 留白口径（portfolio 余额投影 / vault 账户活动行，ADR-0323 §5：跨 context 生产代码走本门）——
export { NO_PNL_BLANKING, SpotBalance } from "./domain/entities/SpotBalance";
export type { SpotBalanceFields, SpotPnlBlankContext } from "./domain/entities/SpotBalance";
export type { SpotAccountStateFields } from "./domain/account/SpotAccountState";

// —— spot → USDC 估值（portfolio `buildAccountModeSummary` 的 valuation 入参）——
export { spotBalanceUsdcValue, SpotUsdcMarketIndex } from "./domain/valuation/SpotUsdcValuation";
/** 一次 `spotMetaAndAssetCtxs` → 当帧估值器（SIGLA-1657 账户总览）。 */
export { SpotUsdcValuationRepository } from "./infrastructure/SpotUsdcValuationRepository";
export type {
  SpotUsdcMarketTopology,
  SpotUsdcValuation,
} from "./domain/valuation/SpotUsdcValuation";

// —— spot 行情一次性读（HL `spotMetaAndAssetCtxs` 按 ctx.coin 配对 + `l2Book`，bot `hl__get_markets` / `hl__get_market`）——
export { SpotMarketDataRepository } from "./infrastructure/SpotMarketDataRepository";
export type {
  SpotMarketSnapshot,
  SpotTokenUniverseEntry,
} from "./infrastructure/SpotMarketDataRepository";
export type { SpotL2BookSnapshot } from "./infrastructure/spotChannels";
export type { SpotTicker } from "./domain/entities/SpotTicker";
/** BBO 价差（盘口中缝同口径，分母 = (bid + ask) / 2）。 */
export { projectSpotBbo, projectSpotSpread } from "./domain/entities/SpotSpread";

// —— 现货订单 / 成交 / TWAP 一次性读（HL `frontendOpenOrders` / `historicalOrders` / `orderStatus` / `userFillsByTime` /
//    `twapHistory` / `userTwapSliceFills`，只留 spot；bot `hl__get_orders` / `hl__get_trade_history`，SIGLA-1823）——
export { SpotAccountActivityRepository } from "./infrastructure/account/SpotAccountActivityRepository";
export type {
  SpotOrderSnapshot,
  SpotOrderStatusEntry,
  SpotTwapHistoryEntry,
  SpotTwapSliceFillDto,
} from "./domain/account/SpotAccountDto";
export type { SpotFillFields } from "./domain/entities/SpotFill";
/** 复盘：时间窗现货成交按 pair 聚合（手续费按 feeToken 分币种，不折算）。 */
export { summarizeSpotTradesByCoin } from "./domain/calculators/spotTradeSummary";
export type {
  SpotCoinTradeSummary,
  SpotFeeTotal,
  SpotTradeFillInput,
} from "./domain/calculators/spotTradeSummary";
