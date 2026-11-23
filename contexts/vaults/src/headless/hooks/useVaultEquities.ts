import { queryOptions, useQuery, type UseQueryResult } from "@tanstack/react-query";

import { demandQueryGates, type Address, type MarketDataDemand } from "@sigla/shared-kernel";

import type { VaultDepositorEquity } from "../../domain/Vault";
import type { VaultsRuntime } from "../providers/vaultsRuntime";
import { useVaultsRuntime } from "../providers/vaultsRuntimeSlot";

/** 用户权益读：身份相关，`useVaultDiscovery` 与 `useVaultEquities` 共用同 key 不重发（SIGLA-1299）。 */
export function vaultEquitiesQueryOptions(runtime: VaultsRuntime, user: Address | undefined) {
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- runtime 与 Provider 同寿；user 才是查询身份
  return queryOptions<readonly VaultDepositorEquity[]>({
    queryKey: ["vaults", "userEquities", user],
    queryFn: () => {
      if (!user) throw new Error("useVaultEquities: no user");
      return runtime.info.getUserVaultEquities(user);
    },
    staleTime: 30_000,
  });
}

export function useVaultEquities(
  user: Address | undefined,
  demand: MarketDataDemand,
): UseQueryResult<readonly VaultDepositorEquity[], Error> {
  const runtime = useVaultsRuntime();
  return useQuery({
    ...vaultEquitiesQueryOptions(runtime, user),
    ...demandQueryGates(demand, user !== undefined),
  });
}
