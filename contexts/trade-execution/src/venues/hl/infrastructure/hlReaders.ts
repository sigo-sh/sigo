import { PerpsAccountActivityRepository, PerpsInfoRepository } from "@sigla/perps/server";
import { PortfolioInfoRepository, type AccountModeSummaryMode } from "@sigla/portfolio/server";
import type { Address, createInfoClient } from "@sigla/shared-kernel/server";
import {
  SpotAccountActivityRepository,
  SpotAccountRepository,
  SpotMarketDataRepository,
  SpotUsdcValuationRepository,
} from "@sigla/spot/server";

import type { HlReaders } from "../read/hlReaders";

export type HyperliquidInfoClient = ReturnType<typeof createInfoClient>;

const ACCOUNT_MODES: ReadonlySet<string> = new Set<AccountModeSummaryMode>([
  "unifiedAccount",
  "portfolioMargin",
  "disabled",
  "default",
  "dexAbstraction",
]);

/**
 * `HlReaders` 的 HL 实现：读全部来自 perps / spot / portfolio 的 `/server` 门 repository（与 App 同一份
 * wire 解码）。唯一的直读是账户模式 `userAbstraction`——account context 没有 `/server` 门，该读是一个
 * 枚举值、无解码逻辑，按 portfolio 的 `AccountModeSummaryMode` 校验后透传（未知值 = 协议漂移，直接抛）。
 * 见 https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#query-a-users-abstraction-state
 */
export function createHyperliquidReaders(info: HyperliquidInfoClient): HlReaders {
  const perps = new PerpsInfoRepository(info);
  const perpsActivity = new PerpsAccountActivityRepository(info);
  const spotAccount = new SpotAccountRepository(info);
  const spotValuation = new SpotUsdcValuationRepository(info);
  const portfolio = new PortfolioInfoRepository(info);
  const spotMarkets = new SpotMarketDataRepository(info);
  const spotActivity = new SpotAccountActivityRepository(info);
  return {
    assetCtxs: () => perps.getAllAssetCtxs(),
    perpOrderMarkets: () => perps.getMainDexOrderMarkets(),
    marketFundingHistory: (coin, startTime, endTime) =>
      perps.getMarketFundingHistory(coin, startTime, endTime),
    perpBook: (coin, nSigFigs) => perps.getL2Book(coin, nSigFigs),
    spotBook: (coin, nSigFigs) => spotMarkets.getL2Book(coin, nSigFigs),
    spotMarkets: () => spotMarkets.getMarkets(),
    tradeCapacity: (user, coin) => perps.getTradeCapacity(user, coin),
    candles: (request) => perps.getCandleSnapshot(request),
    mainDexAccount: (user) => perps.getMainDexAccount(user),
    spotAccount: (user) => spotAccount.getSpotAccountState(user),
    spotValuation: () => spotValuation.getUsdcValuation(),
    accountMode: async (user: Address) => {
      const mode = await info.userAbstraction({ user });
      if (!ACCOUNT_MODES.has(mode)) throw new Error(`unknown account abstraction mode: ${mode}`);
      return mode;
    },
    perpOpenOrders: (user) => perpsActivity.getMainDexOpenOrders(user),
    spotOpenOrders: (user) => spotActivity.getOpenOrders(user),
    perpOrderHistory: (user) => perpsActivity.getMainDexHistoricalOrders(user),
    spotOrderHistory: (user) => spotActivity.getHistoricalOrders(user),
    perpOrderStatus: (user, oid) => perpsActivity.getMainDexOrderStatus(user, oid),
    spotOrderStatus: (user, oid) => spotActivity.getOrderStatus(user, oid),
    perpTwapHistory: (user) => perpsActivity.getMainDexTwapHistory(user),
    spotTwapHistory: (user) => spotActivity.getTwapHistory(user),
    perpTwapSliceFills: (user) => perpsActivity.getMainDexTwapSliceFills(user),
    spotTwapSliceFills: (user) => spotActivity.getTwapSliceFills(user),
    mainDexRecentFills: (user) => perps.getMainDexRecentFills(user),
    mainDexFills: (user, startTime, endTime) =>
      perps.getMainDexFillsInWindow(user, startTime, endTime),
    spotFills: (user, startTime, endTime) =>
      spotActivity.getFillsInWindow(user, startTime, endTime),
    mainDexFunding: (user, startTime, endTime) =>
      perps.getMainDexFundingInWindow(user, startTime, endTime),
    portfolioHistory: (user) => portfolio.getPortfolioHistory(user),
  };
}
