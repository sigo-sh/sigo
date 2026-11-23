import { useQuery } from "@tanstack/react-query";

import { useEarnInterest, type EarnInterestRecord } from "@sigla/lending";
import {
  useAllPerpMarkets,
  useFundingHistory,
  useMarkPrices,
  useOpenOrders,
  useOrderHistory,
  usePerpsDexPositions,
  useTwapStates,
  useUserFills,
  type PerpMarket,
  type PerpsDexPositions,
  type TwapOrder,
} from "@sigla/perps";
import { positionMarginView } from "@sigla/perps/server";
import { usePlatformRuntime } from "@sigla/runtime-registry";
import {
  demandQueryGates,
  formatDateTime,
  formatOfficialQuote,
  isExplorerTransactionHash,
  type Address,
  type MarketDataDemand,
} from "@sigla/shared-kernel";
import { useRefreshSpotAccount, useSpotTokenDirectory } from "@sigla/spot";

import type { AccountHistoryRead } from "../../application/accountHistoryRead";
import type {
  PortfolioActivityData,
  PortfolioFundingActivityRow,
  PortfolioInterestActivityRow,
  PortfolioOrderHistoryActivityRow,
  PortfolioPositionActivityRow,
  PortfolioTradeActivityRow,
  PortfolioTransferActivityRow,
  PortfolioTwapActivityRow,
} from "../../application/PortfolioActivityData";
import {
  DASH,
  formatElapsedHms,
  formatMaybePrice,
  formatMaybeSize,
  formatSignedAssetAmount,
  formatSignedPercent,
  formatSignedQuote,
  formatTokenSigned,
  formatTokenSignedExplicit,
  formatTransferFee,
  formatTwapRuntime,
  toneFor,
} from "../../application/portfolioActivityFormat";
import { projectPortfolioTradingActivity } from "../../application/projectPortfolioTradingActivity";
import {
  EMPTY_ACROSS_BRIDGE_CONTEXT,
  type AcrossBridgeLegRecord,
} from "../../domain/calculators/PortfolioTransferClassifier";
import type { PortfolioTransferEvent } from "../../domain/PortfolioActivity";
import { fetchAcrossHyperliquidTransfers } from "../../infrastructure/AcrossBridgeTransfersReader";
import type { PortfolioTransferHistory } from "../../infrastructure/PortfolioInfoRepository";
import { usePortfolioRuntime } from "../providers/portfolioRuntimeSlot";
import { useAccountHistoryTableRead } from "./useAccountHistoryTableRead";
import { usePortfolioBalances, type PortfolioBalancesRead } from "./usePortfolioBalances";

const EMPTY_TRANSFER_HISTORY: PortfolioTransferHistory = { transfers: [] };
const EMPTY_INTEREST: ReadonlyArray<EarnInterestRecord> = [];
const EMPTY_ACROSS_RECORDS: ReadonlyArray<AcrossBridgeLegRecord> = [];
const MAX_ACTIVITY_ROWS = 100;

interface PortfolioActivityQueryState {
  readonly activity: PortfolioActivityData;
  readonly isLoading: boolean;
  readonly isError: boolean;
  readonly refetch: () => void;
  /**
   * 余额行（`activity.balances`）自己的读状态（SIGLA-1060），同 `usePortfolioBalances().status`。
   * 不借聚合 `isLoading`（那会被挂单 / 成交 / 历史表等无关来源拖住）。
   */
  readonly balancesStatus: PortfolioBalancesRead["status"];
  /**
   * 三张历史表的**逐表**读状态（SIGLA-519）。行也在各自的 read 里，故壳可以只消费 read，
   * 永远拿不到「脱离状态的裸行数组」。聚合的 `isLoading` / `isError` / `refetch` 仍在，
   * 供仍按整屏取数的既有消费方（web Portfolio / Vault 表）使用。
   */
  readonly orderHistory: AccountHistoryRead<PortfolioOrderHistoryActivityRow>;
  readonly tradeHistory: AccountHistoryRead<PortfolioTradeActivityRow>;
  readonly fundingHistory: AccountHistoryRead<PortfolioFundingActivityRow>;
}

/**
 * 逐 DEX 展开持仓行（主 DEX + HIP-3，SIGLA-910）。uPnL / ROE 对着持仓**所属 DEX** 的账户切片算；
 * Value 单位取该 DEX 抵押币符号（官方同口径：`positionValue` + collateral 符号，查不到留空），
 * 不臆造 USDC。Margin 沿用官方 `$X (Cross|Isolated)`，不随抵押币变。
 */
export function buildPositions(input: {
  readonly dexes: ReadonlyArray<PerpsDexPositions>;
  readonly markets: ReadonlyMap<string, PerpMarket>;
  readonly markPxByCoin: ReadonlyMap<string, string>;
  readonly collateralSymbolFor: (token: number) => string | undefined;
}): ReadonlyArray<PortfolioPositionActivityRow> {
  return input.dexes.flatMap(({ account, collateralToken }) => {
    const collateralSymbol =
      collateralToken === undefined ? undefined : input.collateralSymbolFor(collateralToken);
    return account.getOpenPositions().flatMap((position) => {
      const market = input.markets.get(position.coin);
      if (!market) return [];

      const markPx = input.markPxByCoin.get(position.coin);
      // 逐行保证金视图：perps `positionMarginView`，与持仓表同一份 `MarginService` 口径。
      const view = positionMarginView({ position, market, account, markPrice: markPx });
      const pnlText =
        view === undefined
          ? DASH
          : `${formatSignedQuote(view.unrealizedPnL)} (${formatSignedPercent(
              view.returnOnEquity.multipliedBy(100),
            )})`;
      const funding = position.cumFunding.sinceOpen.negated();

      return [
        {
          id: position.coin,
          coin: position.coin,
          side: position.isLong ? "long" : "short",
          leverage: `${String(position.leverage)}x`,
          size: formatMaybeSize(market, position.absSize, position.coin),
          value: view ? withUnit(formatOfficialQuote(view.notional), collateralSymbol) : DASH,
          entry: market.formatOfficialPriceFormatted(position.entryPrice),
          mark: markPx === undefined ? DASH : market.formatOfficialPriceFormatted(markPx),
          pnl: pnlText,
          pnlTone: view === undefined ? "neutral" : toneFor(view.unrealizedPnL),
          liq: position.liquidationPrice
            ? market.formatOfficialPriceFormatted(position.liquidationPrice)
            : DASH,
          margin: position.marginUsed.isZero()
            ? DASH
            : `$${formatOfficialQuote(position.marginUsed)} (${position.isIsolated ? "Isolated" : "Cross"})`,
          funding: formatSignedQuote(funding),
        },
      ];
    });
  });
}

function withUnit(amount: string, unit: string | undefined): string {
  return unit === undefined ? amount : `${amount} ${unit}`;
}

function buildTwap(
  rows: ReadonlyArray<TwapOrder>,
  markets: ReadonlyMap<string, PerpMarket>,
  locale: string,
): ReadonlyArray<PortfolioTwapActivityRow> {
  return rows.slice(0, MAX_ACTIVITY_ROWS).map((twap, index) => {
    const market = markets.get(twap.coin);
    const averagePrice = twap.averagePrice;
    return {
      id: `twap-${String(twap.twapId ?? index)}-${String(twap.startTime)}`,
      coin: twap.coin,
      direction: twap.isBuy ? "Long" : "Short",
      directionSide: twap.isBuy ? "long" : "short",
      totalSize: formatMaybeSize(market, twap.size, twap.coin),
      executed: formatMaybeSize(market, twap.executedSize, twap.coin),
      averagePrice: averagePrice ? formatMaybePrice(market, averagePrice) : DASH,
      elapsed: formatElapsedHms(twap.startTime),
      runtime: formatTwapRuntime(twap.totalMinutes),
      reduceOnly: twap.reduceOnly ? "Yes" : "No",
      created: formatDateTime(twap.createdTime ?? twap.startTime, locale),
    };
  });
}

/**
 * Earn Interest 读模型归 lending（ADR-0165 §4）；这里只做 Portfolio 视图的格式化。
 * 全量不截断（SIGLA-1287）：壳层分页负责「翻到首条」。
 */
function buildInterest(
  records: ReadonlyArray<EarnInterestRecord>,
  locale: string,
  tokenLabel: (l1Name: string) => string,
): ReadonlyArray<PortfolioInterestActivityRow> {
  return records.map((record): PortfolioInterestActivityRow => ({
    id: record.id,
    time: formatDateTime(record.time, locale),
    token: tokenLabel(record.token),
    paid: formatTokenSigned(record.paid),
    paidTone: toneFor(record.paid),
    earned: formatTokenSigned(record.earned),
    earnedTone: toneFor(record.earned),
    earnedValue: formatTokenSignedExplicit(record.earned),
  }));
}

/** 全量不截断（SIGLA-1287）：壳层分页负责「翻到首条」。 */
function buildTransfers(
  events: ReadonlyArray<PortfolioTransferEvent>,
  locale: string,
  tokenLabel: (l1Name: string) => string,
): ReadonlyArray<PortfolioTransferActivityRow> {
  return events.map((event): PortfolioTransferActivityRow => {
    const assetLabel = tokenLabel(event.asset);
    return {
      id: event.id,
      time: formatDateTime(event.time, locale),
      // 桥腿行在 Across 尚未索引到对应 nonce 前为 Pending/warn（SIGLA-1305）；其余行恒 Completed/up。
      status: event.status === "pending" ? "Pending" : "Completed",
      statusTone: event.status === "pending" ? "warn" : "up",
      action: event.action,
      actionKind: event.actionKind,
      source: event.source,
      destination: event.destination,
      counterpartyAddress: event.counterpartyAddress,
      // 原生数量 + 资产，不折美元（SIGLA-1286）。
      valueChange: `${formatSignedAssetAmount(event.amount)} ${assetLabel}`,
      valueChangeTone: toneFor(event.amount),
      fee: transferFeeText(event, tokenLabel),
      hash: event.hash,
      hasExplorerLink: isExplorerTransactionHash(event.hash),
      bridgeExplorerTxUrl: event.bridgeExplorerTxUrl,
      valueChangeValue: formatSignedAssetAmount(event.amount),
      valueChangeAsset: assetLabel,
      feeValue: transferFeeValue(event),
      feeAsset: tokenLabel(event.feeAsset),
    };
  });
}

/** 非 USDC 的 token 计费（spotTransfer / send 的 `feeToken`）单位改印显示名（ADR-0167）；其余照旧。 */
function transferFeeText(
  event: PortfolioTransferEvent,
  tokenLabel: (l1Name: string) => string,
): string {
  if (event.feeAmount === null || event.feeAsset === "USDC") return formatTransferFee(event.fee);
  return `${event.feeAmount} ${tokenLabel(event.feeAsset)}`;
}

/** USDC 费用走 quote 展示口径（同 `fee` 字段）；其他 token 费用照 HL 原值印。 */
function transferFeeValue(event: PortfolioTransferEvent): string | null {
  if (event.feeAmount === null) return null;
  return event.feeAsset === "USDC" ? formatOfficialQuote(event.feeAmount) : event.feeAmount;
}

function emptyActivity(): PortfolioActivityData {
  return {
    balances: [],
    positions: [],
    openOrders: [],
    twap: [],
    tradeHistory: [],
    fundingHistory: [],
    orderHistory: [],
    interest: [],
    transfers: [],
  };
}

export function usePortfolioActivity(
  user: Address | undefined,
  demand: MarketDataDemand,
  locale: string,
): PortfolioActivityQueryState {
  const runtime = usePortfolioRuntime();
  const hasUser = user !== undefined;
  const perpPositions = usePerpsDexPositions(user, demand);
  const openOrders = useOpenOrders(user, demand);
  const twap = useTwapStates(user, demand);
  const fills = useUserFills(user, demand);
  const funding = useFundingHistory(user, demand);
  const orders = useOrderHistory(user, demand);
  const balances = usePortfolioBalances(user, demand);
  const spotTokens = useSpotTokenDirectory(demand);
  // 只带 L1 名的 ledger / 利息字段 → Spot Token Display Name（ADR-0167）。
  const tokenLabel = (l1Name: string) => spotTokens.displayNameOf(l1Name);
  // USDC 在 HyperEVM 的桥合约地址（SIGLA-1286，`send` 的 Deposit 判别用）；spot meta 未到位时为
  // `null`，分类器退回 `Send`——meta 到位后 queryKey 带上它触发重算，不会卡死在错判上。
  const usdcEvmContractAddress = spotTokens.usdcToken?.evmContract?.address ?? null;
  const refreshSpot = useRefreshSpotAccount(user);
  // 全 multiverse：持仓与成交 / 挂单都可能落在 HIP-3 DEX（`xyz:*`），只取主 DEX 会把它们整条丢掉。
  const perpMarkets = useAllPerpMarkets();
  const { markets, isLoading: marketsLoading } = perpMarkets;
  const perpDexes = perpPositions.data ?? [];
  // 只订持仓 coin 的 activeAssetCtx，不订全市场 ctx（ADR-0152 决策 4）。
  const markPxByCoin = useMarkPrices(
    perpDexes.flatMap(({ account }) => account.getOpenPositions().map((position) => position.coin)),
    demand,
  );
  const interest = useEarnInterest(user, demand);
  // Across `/hyperliquid-transfers`（SIGLA-1305）：读失败 / 未到位时各自 `data` 为 `undefined`，
  // 下方取 `?? EMPTY_ACROSS_RECORDS` 退回空表——桥腿行据此退回 SIGLA-1286 既有泛化语义，
  // 不把第三方 API 故障传染成整张转账表的 isError（AC4：不白屏）。
  const acrossIndexerApiUrl = usePlatformRuntime().network.getAcrossIndexerApiUrl();
  const acrossDeposits = useQuery<ReadonlyArray<AcrossBridgeLegRecord>>({
    queryKey: ["portfolio", "acrossTransfers", "in", user, acrossIndexerApiUrl],
    queryFn: () => {
      if (!user) throw new Error("usePortfolioActivity: no address");
      return fetchAcrossHyperliquidTransfers(acrossIndexerApiUrl, "in", user);
    },
    ...demandQueryGates(demand, hasUser),
    staleTime: 30_000,
    refetchInterval: 30_000,
  });
  const acrossWithdrawals = useQuery<ReadonlyArray<AcrossBridgeLegRecord>>({
    queryKey: ["portfolio", "acrossTransfers", "out", user, acrossIndexerApiUrl],
    queryFn: () => {
      if (!user) throw new Error("usePortfolioActivity: no address");
      return fetchAcrossHyperliquidTransfers(acrossIndexerApiUrl, "out", user);
    },
    ...demandQueryGates(demand, hasUser),
    staleTime: 30_000,
    refetchInterval: 30_000,
  });
  const acrossDepositRecords = acrossDeposits.data ?? EMPTY_ACROSS_RECORDS;
  const acrossWithdrawalRecords = acrossWithdrawals.data ?? EMPTY_ACROSS_RECORDS;
  const acrossBridgeContext = hasUser
    ? {
        depositsByNonce: new Map(acrossDepositRecords.map((record) => [record.nonce, record])),
        withdrawalsByNonce: new Map(
          acrossWithdrawalRecords.map((record) => [record.nonce, record]),
        ),
      }
    : EMPTY_ACROSS_BRIDGE_CONTEXT;
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- runtime 与 Provider 同寿；user 才是查询身份
  const transferHistory = useQuery<PortfolioTransferHistory>({
    queryKey: [
      "portfolio",
      "transferHistory",
      user,
      usdcEvmContractAddress,
      acrossDepositRecords,
      acrossWithdrawalRecords,
    ],
    queryFn: () => {
      if (!user) throw new Error("usePortfolioActivity: no address");
      return runtime.info.getTransferHistory(
        user,
        { evmContractAddress: usdcEvmContractAddress },
        acrossBridgeContext,
      );
    },
    ...demandQueryGates(demand, hasUser),
    refetchInterval: 60_000,
  });

  const marketByCoin = new Map(markets.map((market) => [market.coin, market]));
  const tradingActivity = projectPortfolioTradingActivity({
    openOrders: openOrders.data ?? [],
    fills: fills.data ?? [],
    funding: funding.data ?? [],
    orderHistory: orders.data ?? [],
    markets: marketByCoin,
    locale,
  });
  const transferHistoryData = transferHistory.data ?? EMPTY_TRANSFER_HISTORY;
  // 逐表读状态：`hasSnapshot` 取各自 query 的 `data !== undefined`，绝不用 rows 长度反推
  // （零行既可能是真实空历史，也可能是失败后投影兜的空数组，rows 分不出来）。
  // perp markets 是三张表共同的**联表输入**：投影按 coin join 市场，join 不上的行会被整条丢掉，
  // 故市场没到 / 读失败时零行不是真实空态（见 `AccountHistoryJoinRead`）。
  const marketsJoin = {
    isReady: perpMarkets.isReady,
    isError: perpMarkets.isError,
    refetch: perpMarkets.refetch,
  };
  const orderHistoryRead = useAccountHistoryTableRead({
    identity: user,
    rows: tradingActivity.orderHistory,
    hasSnapshot: orders.data !== undefined,
    isError: orders.isError,
    refetch: orders.refetch,
    join: marketsJoin,
  });
  const tradeHistoryRead = useAccountHistoryTableRead({
    identity: user,
    rows: tradingActivity.tradeHistory,
    hasSnapshot: fills.data !== undefined,
    isError: fills.isError,
    refetch: fills.refetch,
    join: marketsJoin,
  });
  const fundingHistoryRead = useAccountHistoryTableRead({
    identity: user,
    rows: tradingActivity.fundingHistory,
    hasSnapshot: funding.data !== undefined,
    isError: funding.isError,
    refetch: funding.refetch,
    join: marketsJoin,
  });
  const activity = hasUser
    ? {
        balances: balances.balances,
        positions: buildPositions({
          dexes: perpDexes,
          markets: marketByCoin,
          markPxByCoin,
          collateralSymbolFor: (token) => spotTokens.tokenFor(token)?.displayName,
        }),
        openOrders: tradingActivity.openOrders,
        twap: buildTwap(twap.data ?? [], marketByCoin, locale),
        tradeHistory: tradingActivity.tradeHistory,
        fundingHistory: tradingActivity.fundingHistory,
        orderHistory: tradingActivity.orderHistory,
        interest: buildInterest(interest.data ?? EMPTY_INTEREST, locale, tokenLabel),
        transfers: buildTransfers(transferHistoryData.transfers, locale, tokenLabel),
      }
    : emptyActivity();

  return {
    activity,
    isLoading:
      hasUser &&
      (perpPositions.isLoading ||
        openOrders.isLoading ||
        twap.isLoading ||
        fills.isLoading ||
        funding.isLoading ||
        orders.isLoading ||
        balances.status === "loading" ||
        marketsLoading ||
        interest.isLoading ||
        transferHistory.isLoading),
    isError:
      hasUser &&
      (openOrders.isError ||
        twap.isError ||
        fills.isError ||
        funding.isError ||
        orders.isError ||
        balances.status === "error" ||
        interest.isError ||
        transferHistory.isError),
    balancesStatus: balances.status,
    refetch: () => {
      void openOrders.refetch();
      void twap.refetch();
      void fills.refetch();
      void funding.refetch();
      void orders.refetch();
      void refreshSpot();
      void interest.refetch();
      void acrossDeposits.refetch();
      void acrossWithdrawals.refetch();
      void transferHistory.refetch();
    },
    orderHistory: orderHistoryRead,
    tradeHistory: tradeHistoryRead,
    fundingHistory: fundingHistoryRead,
  };
}
