// HL venue 读 tool（与条件检查）的读端口（ADR-0221 §2：用例在 `application/hl/`）。只经 perps / spot / portfolio 的 `/server` 门。
import type {
  AccountSummary,
  AssetCtx,
  HistoricalOrderEntry,
  L2BookSnapshot,
  MarketFundingRate,
  OpenOrder,
  PerpOrderMarket,
  PerpsDexAccountRisk,
  TradeCapacity,
  TwapHistoryEntry,
  UserFill,
  UserFunding,
} from "@sigla/perps/server";
import type { AccountModeSummaryMode, PortfolioHistorySnapshot } from "@sigla/portfolio/server";
import type { Address, Candle, CandleSnapshotRequest, Cloid } from "@sigla/shared-kernel/server";
import type {
  SpotAccountStateFields,
  SpotFillFields,
  SpotL2BookSnapshot,
  SpotMarketSnapshot,
  SpotOrderSnapshot,
  SpotOrderStatusEntry,
  SpotTwapHistoryEntry,
  SpotTwapSliceFillDto,
  SpotUsdcValuation,
} from "@sigla/spot/server";

import type { HlBookSigFigs } from "../tools/hlMarkets";

/** 读端口：HL `/info` 的各项读，由 infrastructure 用三道门的 repository 实现（测试换预录响应）。 */
export interface HlReaders {
  assetCtxs(): Promise<ReadonlyMap<string, AssetCtx>>;
  /** 主 DEX 的下单元数据 + 当帧 mark（写管线报价，SIGLA-1832；与 `assetCtxs` 同一请求体）。 */
  perpOrderMarkets(): Promise<ReadonlyMap<string, PerpOrderMarket>>;
  marketFundingHistory(
    coin: string,
    startTime: number,
    endTime: number,
  ): Promise<ReadonlyArray<MarketFundingRate>>;
  /** 一次 `l2Book` 快照（缺省 full precision）；perp 按 coin、spot 按 universe name。 */
  perpBook(coin: string, nSigFigs?: HlBookSigFigs): Promise<L2BookSnapshot | undefined>;
  spotBook(coin: string, nSigFigs?: HlBookSigFigs): Promise<SpotL2BookSnapshot | undefined>;
  /** spot 全部 pair 的拓扑 + 当帧行情（按 ctx.coin 配对）。 */
  spotMarkets(): Promise<ReadonlyArray<SpotMarketSnapshot>>;
  /** 单 (user, perp coin) 的逐方向额度与权威杠杆（`activeAssetData`）。 */
  tradeCapacity(user: Address, coin: string): Promise<TradeCapacity>;
  candles(request: CandleSnapshotRequest): Promise<ReadonlyArray<Candle>>;
  mainDexAccount(
    user: Address,
  ): Promise<{ readonly summary: AccountSummary; readonly risk: PerpsDexAccountRisk }>;
  spotAccount(user: Address): Promise<SpotAccountStateFields>;
  spotValuation(): Promise<SpotUsdcValuation>;
  accountMode(user: Address): Promise<AccountModeSummaryMode>;
  // —— 订单 / 成交 / TWAP（`hl__get_orders` / `hl__get_trade_history`）：perp 侧只主 DEX，spot 侧只现货；两侧请求体相同，
  //    bot 的 InfoClient 在途合并只打一次上游 ——
  perpOpenOrders(user: Address): Promise<ReadonlyArray<OpenOrder>>;
  spotOpenOrders(user: Address): Promise<ReadonlyArray<SpotOrderSnapshot>>;
  perpOrderHistory(user: Address): Promise<ReadonlyArray<HistoricalOrderEntry>>;
  spotOrderHistory(user: Address): Promise<ReadonlyArray<SpotOrderStatusEntry>>;
  /** 按 oid 或 cloid 单查；没有 / 不在这一侧 → null。 */
  perpOrderStatus(user: Address, oid: number | Cloid): Promise<HistoricalOrderEntry | null>;
  spotOrderStatus(user: Address, oid: number | Cloid): Promise<SpotOrderStatusEntry | null>;
  perpTwapHistory(user: Address): Promise<ReadonlyArray<TwapHistoryEntry>>;
  spotTwapHistory(user: Address): Promise<ReadonlyArray<SpotTwapHistoryEntry>>;
  perpTwapSliceFills(
    user: Address,
  ): Promise<ReadonlyArray<{ readonly twapId: number; readonly fill: UserFill }>>;
  spotTwapSliceFills(user: Address): Promise<ReadonlyArray<SpotTwapSliceFillDto>>;
  /** 最近成交（单次 `userFills`，至多 2000 笔，主 DEX）：读第三方地址用，请求数恒为 1。 */
  mainDexRecentFills(user: Address): Promise<ReadonlyArray<UserFill>>;
  mainDexFills(user: Address, startTime: number, endTime: number): Promise<ReadonlyArray<UserFill>>;
  spotFills(
    user: Address,
    startTime: number,
    endTime: number,
  ): Promise<ReadonlyArray<SpotFillFields>>;
  mainDexFunding(
    user: Address,
    startTime: number,
    endTime: number,
  ): Promise<ReadonlyArray<UserFunding>>;
  portfolioHistory(user: Address): Promise<ReadonlyArray<PortfolioHistorySnapshot>>;
}
