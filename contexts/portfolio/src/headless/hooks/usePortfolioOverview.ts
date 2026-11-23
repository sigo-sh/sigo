import { useAccountMode } from "@sigla/account";
import { isUnifiedBalanceMode } from "@sigla/account/server";
import { useAccountSummary } from "@sigla/perps";
import type { Address, MarketDataDemand } from "@sigla/shared-kernel";
import {
  useRefreshSpotAccount,
  useSpotBalanceList,
  useSpotEarnBalance,
  useSpotMarkPx,
  useSpotUsdcValuation,
  type SpotBalance,
} from "@sigla/spot";
import { useStakingSummary } from "@sigla/staking";
import { useVaultEquities } from "@sigla/vaults";

import { hypeUsdcMark } from "../../domain/calculators/StakingEquityCalculator";
import {
  buildPortfolioOverview,
  type PortfolioOverview,
  type SpotBalanceValuationInput,
} from "../../domain/PortfolioOverview";
import { usePullRefreshFlight } from "./usePullRefreshFlight";

interface PortfolioOverviewQueryState {
  readonly overview: PortfolioOverview;
  readonly isLoading: boolean;
  readonly isError: boolean;
  readonly refetch: () => void;
  /** 用户手势（下拉刷新）在飞——由本次刷新的 Promise 生命周期驱动，不是任一来源 query 的后台轮询态。 */
  readonly isRefreshing: boolean;
}

export function usePortfolioOverview(
  user: Address | undefined,
  demand: MarketDataDemand,
): PortfolioOverviewQueryState {
  const hasUser = user !== undefined;
  const mode = useAccountMode(user, demand);
  const perps = useAccountSummary(user, demand);
  const spot = useSpotBalanceList(user, demand);
  const spotMarkPx = useSpotMarkPx(demand);
  const refreshSpot = useRefreshSpotAccount(user);
  const earn = useSpotEarnBalance(user, demand);
  const vaults = useVaultEquities(user, demand);
  const staking = useStakingSummary(user, demand);
  // HYPE 价与上面 spot HYPE 余额同一份 spot ctx 帧（useSpotMarkPx 与估值器读同一帧）。
  const hypeMark = hypeUsdcMark(useSpotUsdcValuation(demand));

  const spotBalances: ReadonlyArray<SpotBalanceValuationInput> = spot.balances.map(
    (balance: SpotBalance) => ({
      coin: balance.coin,
      total: balance.total.toFixed(),
      markPx: spotMarkPx(balance),
    }),
  );
  const currentPerps = perps.data?.address === user ? perps.data : undefined;
  const requiresPerps = mode.data !== undefined && !isUnifiedBalanceMode(mode.data);

  const flight = usePullRefreshFlight(() =>
    Promise.allSettled([
      mode.refetch(),
      perps.refetch(),
      refreshSpot(),
      earn.refetch(),
      vaults.refetch(),
      staking.refetch(),
    ]),
  );

  return {
    overview: buildPortfolioOverview({
      accountMode: mode.data,
      ...(currentPerps === undefined
        ? {}
        : { perpsAccountValueUsdc: currentPerps.accountValue.toFixed() }),
      ...(spot.isLoading || spot.isError ? {} : { spotBalances }),
      ...(vaults.data === undefined || vaults.isError ? {} : { vaultEquities: vaults.data }),
      ...(earn.balanceUsdc === undefined ? {} : { earnBalanceUsdc: earn.balanceUsdc.toFixed() }),
      ...(staking.data === undefined || staking.isError ? {} : { stakingHoldings: staking.data }),
      ...(hypeMark === undefined ? {} : { hypeMarkUsdc: hypeMark.toFixed() }),
    }),
    isLoading:
      hasUser &&
      (mode.isLoading ||
        spot.isLoading ||
        vaults.isLoading ||
        earn.isLoading ||
        staking.isLoading ||
        (requiresPerps && perps.isLoading)),
    isError:
      hasUser &&
      (mode.isError ||
        spot.isError ||
        vaults.isError ||
        earn.isError ||
        staking.isError ||
        (requiresPerps && perps.isError)),
    refetch: () => void flight.refresh(),
    isRefreshing: flight.isRefreshing,
  };
}
