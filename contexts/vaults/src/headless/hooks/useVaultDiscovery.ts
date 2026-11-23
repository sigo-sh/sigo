import {
  queryOptions,
  useQuery,
  type RefetchOptions,
  type UseQueryResult,
} from "@tanstack/react-query";

import { demandQueryGates, type Address, type MarketDataDemand } from "@sigla/shared-kernel";

import { mapVaultDiscoveryItems, type VaultStatsRow } from "../../application/vaultDiscoveryMapper";
import type { VaultDiscoveryItem } from "../../domain/Vault";
import type { VaultsRuntime } from "../providers/vaultsRuntime";
import { useVaultsRuntime } from "../providers/vaultsRuntimeSlot";
import { vaultEquitiesQueryOptions } from "./useVaultEquities";

/**
 * stats-data 读：与身份无关的 2.7MB 市场读，key 不带 user，列表 / 详情共用独立缓存——冷启 /
 * 换号 / 登出都不重拉（SIGLA-1299）。
 */
export function vaultStatsQueryOptions(runtime: VaultsRuntime) {
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- runtime 与 Provider 同寿，不进 key
  return queryOptions<readonly VaultStatsRow[]>({
    queryKey: ["vaults", "stats"],
    queryFn: () => runtime.stats.listVaultStats(),
    staleTime: 60_000,
  });
}

/**
 * discovery = stats（身份无关）× 用户权益（身份相关，复用 `useVaultEquities` 同 key）合并投影。
 * stats 就绪即可出表；equities 晚到 / 失败时按无存款降级，不拖累骨架或进 error 态——只有 stats
 * 失败才是 error（AC 见 SIGLA-1299）。
 */
export function useVaultDiscovery(
  user: Address | undefined,
  demand: MarketDataDemand,
): UseQueryResult<readonly VaultDiscoveryItem[], Error> {
  const runtime = useVaultsRuntime();
  const statsQuery = useQuery({
    ...vaultStatsQueryOptions(runtime),
    ...demandQueryGates(demand, true),
  });
  const equitiesQuery = useQuery({
    ...vaultEquitiesQueryOptions(runtime, user),
    ...demandQueryGates(demand, user !== undefined),
  });

  const data =
    statsQuery.data !== undefined
      ? mapVaultDiscoveryItems(statsQuery.data, equitiesQuery.data ?? [])
      : undefined;

  // 两条独立 key 的查询合并成一份 `UseQueryResult`：读态（loading/error）跟 stats 走，equities
  // 只参与 data 投影——消费方只读 data/isLoading/isError/isRefetching/refetch 五项，逐个取值
  // 而非整个对象 rest 展开（避免 `@tanstack/query/no-rest-destructuring`：那样会把 statsQuery
  // 全部字段的变化都变成这个合并对象的变化，拖累不相关属性触发的重渲染）。Retry / 下拉刷新经
  // 这里的 refetch 同时刷两条 query（SIGLA-1299 AC）。两条 query 的 TData 不同（原始 stats 行 vs
  // 合并投影），与伪装出的 `VaultDiscoveryItem[]` 结果天然「类型重叠不足」，经 `unknown` 中转。
  return {
    data,
    isLoading: statsQuery.isLoading,
    isError: statsQuery.isError,
    isRefetching: statsQuery.isRefetching,
    refetch: async (options?: RefetchOptions) => {
      const [statsResult, equitiesResult] = await Promise.all([
        statsQuery.refetch(options),
        equitiesQuery.refetch(options),
      ]);
      return {
        data:
          statsResult.data !== undefined
            ? mapVaultDiscoveryItems(statsResult.data, equitiesResult.data ?? [])
            : undefined,
      };
    },
  } as unknown as UseQueryResult<readonly VaultDiscoveryItem[], Error>;
}
