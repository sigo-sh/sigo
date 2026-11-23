/**
 * Vault Account State（`@sigla/vaults` 读模型）→ 共享账户活动表的数据契约 `AccountActivityData`。
 *
 * 行 / 读模型映射（持仓装 `Position`、流水经 perps DTO 工厂 + portfolio 行投影）与 mobile 共用
 * `@sigla/portfolio` 的 `projectVaultAccountActivity`；这里只按 web 表的契约装配，并把 perp 市场目录的加载态并进各表
 * （行按 coin join，目录未到时行会被投影丢掉）。vault 读只收 perp 记录，spot / outcome 两侧恒空。
 */
import type { Order, PerpMarket } from "@sigla/perps";
import type { AccountHistoryRead } from "@sigla/portfolio";
import { projectVaultAccountActivity } from "@sigla/portfolio/shell";
import type { Address } from "@sigla/shared-kernel";
import type {
  VaultAccountState,
  VaultActivityRead,
  VaultFill,
  VaultFunding,
  VaultHistoricalOrder,
  VaultOpenOrdersRead,
  VaultTwapActivityRead,
} from "@sigla/vaults";

import type { AccountActivityData } from "@/account";
import { platformRuntime } from "@/boot/platformRuntime";

const NO_ORDERS: ReadonlyArray<Order> = [];

/**
 * vault 的读只有 isLoading（无失败通道的 host）→ 表契约的读状态：只落 loading / ready，
 * 行为与改读状态前一致（SIGLA-1229 不改 vault 的失败呈现）。
 */
function loadingOrReady<TRow>(
  rows: ReadonlyArray<TRow>,
  isLoading: boolean,
): AccountHistoryRead<TRow> {
  return isLoading ? { kind: "loading" } : { kind: "ready", rows };
}

export interface VaultActivityReads {
  readonly accountState: {
    readonly state: VaultAccountState | undefined;
    readonly isLoading: boolean;
  };
  readonly openOrders: VaultOpenOrdersRead;
  readonly orderHistory: VaultActivityRead<VaultHistoricalOrder>;
  readonly tradeHistory: VaultActivityRead<VaultFill>;
  readonly fundingHistory: VaultActivityRead<VaultFunding>;
  readonly twap: VaultTwapActivityRead;
  /** perp 市场目录（行按 coin join；未到时行会被投影丢掉，故计入加载态）。 */
  readonly perpMarkets: {
    readonly byCoin: ReadonlyMap<string, PerpMarket>;
    readonly isLoading: boolean;
  };
}

export function vaultAccountActivityData(
  vaultAddress: Address | undefined,
  reads: VaultActivityReads,
): AccountActivityData {
  const { openOrders, orderHistory, tradeHistory, fundingHistory, twap, perpMarkets } = reads;
  const { state } = reads.accountState;
  const {
    summary,
    positions: positionRows,
    spotBalances,
    openOrders: openOrderRows,
    fills,
    fundings,
    historicalOrders,
    twap: twapSource,
  } = projectVaultAccountActivity({
    vaultAddress,
    state,
    openOrders: openOrders.state?.orders ?? [],
    orderHistory: orderHistory.rows,
    tradeHistory: tradeHistory.rows,
    fundingHistory: fundingHistory.rows,
    twap: {
      active: twap.active.rows,
      history: twap.history.rows,
      sliceFills: twap.sliceFills.rows,
    },
    perpByCoin: perpMarkets.byCoin,
    network: platformRuntime.network.getCurrentNetwork(),
  });
  return {
    activity: {
      activeMarketKey: undefined,
      activeAssetKey: undefined,
      activeAssetKeys: undefined,
      // vault 详情没有 Outcomes tab（只读视角，InteractiveOnlyTab 排除），恒无活跃市场语境。
      activeOutcomePositionMarketKey: undefined,
      openOrders: openOrderRows,
      fills,
      fundings,
      historicalOrders,
      openOrdersRead: loadingOrReady(openOrderRows, openOrders.isLoading || perpMarkets.isLoading),
      tradeHistoryRead: loadingOrReady(fills, tradeHistory.isLoading || perpMarkets.isLoading),
      fundingHistoryRead: loadingOrReady(
        fundings,
        fundingHistory.isLoading || perpMarkets.isLoading,
      ),
      orderHistoryRead: loadingOrReady(
        historicalOrders,
        orderHistory.isLoading || perpMarkets.isLoading,
      ),
    },
    account: { summary },
    // vault 读只有主 DEX 账户状态：持仓即主 DEX 一个切片。
    positions: {
      rows: positionRows,
      read: loadingOrReady(positionRows, reads.accountState.isLoading || perpMarkets.isLoading),
    },
    perpOrders: { orders: NO_ORDERS, isReady: true },
    spotBalances,
    perpUsdcBalance: state?.perpBalance ?? null,
    openOrdersTruncated: openOrders.state?.isTruncated ?? false,
    twap: {
      active: {
        perp: twapSource.active,
        spot: [],
        isLoading: twap.active.isLoading || perpMarkets.isLoading,
      },
      history: {
        perp: twapSource.history,
        spot: [],
        isLoading: twap.history.isLoading || perpMarkets.isLoading,
      },
      fills: {
        perp: twapSource.fills,
        spot: [],
        isLoading: twap.sliceFills.isLoading || perpMarkets.isLoading,
      },
    },
    chaseCount: 0,
  };
}
