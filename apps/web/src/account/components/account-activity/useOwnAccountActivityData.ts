/** 当前账户（交易页 / Portfolio）对共享账户活动表行数据契约的取数实现。 */
import {
  useAccountSummary,
  useChaseSessions,
  useOpenOrders,
  useTwapHistory,
  useTwapHistoryStream,
  useTwapSliceFills,
  useTwapSliceFillsStream,
  useTwapStates,
  type FundingHistoryScope,
  type Order,
  type VisiblePosition,
} from "@sigla/perps";
import { useAccountActivity, useAccountPositionsRead } from "@sigla/portfolio";
import { ACTIVE_MARKET_DATA_DEMAND, type Address } from "@sigla/shared-kernel";
import {
  useSpotBalanceList,
  useSpotChaseSessions,
  useSpotTwapHistory,
  useSpotTwapHistoryStream,
  useSpotTwapSliceFills,
  useSpotTwapSliceFillsStream,
  useSpotTwapStates,
} from "@sigla/spot";
import { countActiveChaseSessions } from "@sigla/trading-kernel";

import type { AccountActivityKind } from "./accountActivityConfig";
import type { AccountActivityData, AccountActivityTwapData } from "./accountActivityData";
import type { AccountActivityTwapSubTab } from "./useAccountActivityViewState";

export type { AccountActivityData } from "./accountActivityData";

const NO_ORDERS: ReadonlyArray<Order> = [];
const NO_POSITIONS: ReadonlyArray<VisiblePosition> = [];

/**
 * 当前账户的 TWAP 三子表。运行中恒订（tab 计数要用）；History / Fill History 各自只在 TWAP tab
 * 停在该子表时拉 REST 快照 + 订 WS 增量（离开即退订），未激活的子表不订、行为空——
 * Market 下拉的候选也就只来自已加载的子表，不为凑选项去拉没在看的那张。
 *
 * @param openSubTab TWAP tab 被看时的当前子表；没在看 TWAP tab 时 null。
 */
function useOwnTwapData(
  address: Address | undefined,
  openSubTab: AccountActivityTwapSubTab | null,
): AccountActivityTwapData {
  const historyAddress = openSubTab === "history" ? address : undefined;
  const fillsAddress = openSubTab === "fills" ? address : undefined;
  useTwapHistoryStream(historyAddress);
  useSpotTwapHistoryStream(historyAddress);
  useTwapSliceFillsStream(fillsAddress);
  useSpotTwapSliceFillsStream(fillsAddress);
  const perpActive = useTwapStates(address, ACTIVE_MARKET_DATA_DEMAND);
  const spotActive = useSpotTwapStates(address);
  const perpHistory = useTwapHistory(historyAddress);
  const spotHistory = useSpotTwapHistory(historyAddress);
  const perpFills = useTwapSliceFills(fillsAddress);
  const spotFills = useSpotTwapSliceFills(fillsAddress);
  return {
    active: {
      perp: perpActive.data ?? [],
      spot: spotActive.data,
      isLoading: perpActive.isLoading || spotActive.isLoading,
    },
    history: {
      perp: perpHistory.data ?? [],
      spot: spotHistory.data,
      isLoading: perpHistory.isLoading || spotHistory.isLoading,
    },
    fills: {
      perp: perpFills.data ?? [],
      spot: spotFills.data,
      isLoading: perpFills.isLoading || spotFills.isLoading,
    },
  };
}

/** 当前账户视角的取数：地址由调用方注入，demand 跟随表的选中 tab 与 Aggregate 偏好。 */
export function useOwnAccountActivityData(
  address: Address | undefined,
  kind: AccountActivityKind,
  view: {
    /** 表当前选中的 tab：历史表只在被看时才拉。 */
    readonly activeTab: string;
    /** TWAP 当前子表：History / Fill History 只在被看时才拉。 */
    readonly twapSubTab: AccountActivityTwapSubTab;
    /** Trade History 的 Aggregate 开关（真实改变 fills 读取）。 */
    readonly aggregateFills: boolean;
    /** Funding History 读范围（Portfolio View All 传 `all`）。 */
    readonly fundingScope: FundingHistoryScope;
  },
): AccountActivityData {
  const activity = useAccountActivity(address, {
    surface: kind,
    screenDemand: ACTIVE_MARKET_DATA_DEMAND,
    aggregateFills: view.aggregateFills,
    fundingScope: view.fundingScope,
    demand: {
      orderHistory: view.activeTab === "orderHistory",
      tradeHistory: view.activeTab === "tradeHistory",
      fundingHistory: view.activeTab === "funding",
    },
  });
  const account = useAccountSummary(address, ACTIVE_MARKET_DATA_DEMAND);
  // 持仓走全 DEX 读（SIGLA-1076）：主 DEX 摘要看不到 HIP-3 仓位。读状态（含失败 / Retry）见
  // `useAccountPositionsRead`（SIGLA-1229）。
  const positionsRead = useAccountPositionsRead(address, ACTIVE_MARKET_DATA_DEMAND);
  const perpOrders = useOpenOrders(address, ACTIVE_MARKET_DATA_DEMAND);
  const spotBalances = useSpotBalanceList(address, ACTIVE_MARKET_DATA_DEMAND);
  const twap = useOwnTwapData(address, view.activeTab === "twap" ? view.twapSubTab : null);
  // Chase 是本机会话（不按地址取），只属当前账户视角。
  const chaseCount = countActiveChaseSessions([...useChaseSessions(), ...useSpotChaseSessions()]);
  return {
    activity,
    account: { summary: account.data },
    positions: {
      rows:
        positionsRead.kind === "ready" || positionsRead.kind === "degraded"
          ? positionsRead.rows
          : NO_POSITIONS,
      read: positionsRead,
    },
    perpOrders: { orders: perpOrders.data ?? NO_ORDERS, isReady: perpOrders.data !== undefined },
    spotBalances: spotBalances.balances,
    perpUsdcBalance: null,
    openOrdersTruncated: false,
    twap,
    chaseCount,
  };
}
