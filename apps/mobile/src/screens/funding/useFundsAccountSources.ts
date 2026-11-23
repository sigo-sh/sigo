// useFundsAccountSources — 出入金会话的读源端口接线（`@sigla/funds` 的 `FundsAccountSources`）。
// funds 不依赖 perps / spot / portfolio：本 hook 只把三家读 hook 的结果原样塞进端口，零规则——
// 映射口径（USDC 定位 / 可动用额 / gas 兜底）与 demand 门（`fundsSourcesDemand`）都在 funds。
//
// 🔒 demand 由 `fundsSourcesDemand(direction, wallet, useScreenDemand(), network)` 算出（ADR-0130）：屏失焦时
// 这几条读也要停订阅。
import type { FundsAccountSources, FundsSourcesDemand } from "@sigla/funds";
import { useAccountSummary } from "@sigla/perps";
import { useRefreshAccountBalances } from "@sigla/portfolio";
import type { Address } from "@sigla/shared-kernel";
import {
  useHyperEvmGasBalance,
  useRefreshSpotAccount,
  useSpotBalanceList,
  useSpotMarkets,
} from "@sigla/spot";

export function useFundsAccountSources(
  address: Address | undefined,
  demand: FundsSourcesDemand,
): FundsAccountSources {
  const accountSummary = useAccountSummary(address, demand.account);
  return {
    accountSummary: {
      data: accountSummary.data,
      isError: accountSummary.isError,
      refetch: accountSummary.refetch,
    },
    refreshAccountBalances: useRefreshAccountBalances(address),
    hyperEvm: {
      tokens: useSpotMarkets(demand.hyperEvm).tokens,
      spotBalances: useSpotBalanceList(address, demand.hyperEvm).balances,
      hypeBalance: useHyperEvmGasBalance(address, demand.hyperEvm),
      refreshCoreBalances: useRefreshSpotAccount(address),
    },
  };
}
