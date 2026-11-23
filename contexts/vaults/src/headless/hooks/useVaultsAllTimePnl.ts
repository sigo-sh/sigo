import { useQueries } from "@tanstack/react-query";
import type BigNumber from "bignumber.js";

import type { Address, MarketDataDemand } from "@sigla/shared-kernel";

import { sumVaultAllTimePnl } from "../../domain/calculators/vaultAllTimePnl";
import { useVaultsRuntime } from "../providers/vaultsRuntimeSlot";
import { useVaultEquities } from "./useVaultEquities";

/**
 * 当前持有 vault 的累计 PnL 合计（USD，带符号）；任一读未到 = undefined。
 *
 * 逐个只读 `vaultDetails(vault, user)` 的 followerState——刻意不复用 `useVaultDetail`
 * （它连带拉 stats-data，冷启动成本高）。无持有 ⇒ 零请求、合计 0。
 */
export function useVaultsAllTimePnl(
  user: Address | undefined,
  demand: MarketDataDemand,
): { readonly data: BigNumber | undefined } {
  const runtime = useVaultsRuntime();
  const equities = useVaultEquities(user, demand);
  const vaultAddresses = equities.data?.map((equity) => equity.vaultAddress);
  return useQueries({
    // eslint-disable-next-line @tanstack/query/exhaustive-deps -- runtime 与 Provider 同寿；vault / user 才是查询身份
    queries: (vaultAddresses ?? []).map((vaultAddress) => ({
      queryKey: ["vaults", "followerAllTimePnl", vaultAddress, user],
      queryFn: async () => {
        const detail = await runtime.info.getVaultDetails(vaultAddress, user);
        return detail?.followerState?.allTimePnl ?? null;
      },
      staleTime: 60_000,
    })),
    combine: (results) => {
      if (vaultAddresses === undefined) return { data: undefined };
      if (results.some((result) => result.data === undefined)) return { data: undefined };
      return { data: sumVaultAllTimePnl(results.map((result) => result.data ?? null)) };
    },
  });
}
