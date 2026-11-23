import { useQuery, type UseQueryResult } from "@tanstack/react-query";

import type { Address } from "@sigla/shared-kernel";

import { mapVaultDiscoveryItems } from "../../application/vaultDiscoveryMapper";
import { loadRawVaultDetail, projectVaultDetail } from "../../application/vaultReadProjection";
import type { VaultDetail } from "../../domain/Vault";
import { useVaultsRuntime } from "../providers/vaultsRuntimeSlot";
import { vaultStatsQueryOptions } from "./useVaultDiscovery";

export function useVaultDetail(
  vaultId: string,
  user: Address | undefined,
): UseQueryResult<VaultDetail | null, Error> {
  const runtime = useVaultsRuntime();
  // stats 是详情的依赖读而非被动读缓存：深链冷启动也主动拉，晚到时 select 重投影（SIGLA-991）。
  // 身份无关、与列表共用同 key（SIGLA-1299）；user 专属的 yourDepositUsd 走 detail 自带的
  // followerState，不再混进 stats 合并（见 vaultDetailMapper 的取值顺序）。
  const discoveryItems = useQuery({
    ...vaultStatsQueryOptions(runtime),
    select: (statsRows) => mapVaultDiscoveryItems(statsRows, []),
  }).data;
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- runtime 与 Provider 同寿；vaultId/user 才是查询身份
  return useQuery({
    queryKey: ["vaults", "detail", vaultId, user],
    queryFn: () => loadRawVaultDetail(runtime, vaultId, user),
    select: (raw) => projectVaultDetail(raw, discoveryItems),
    staleTime: 60_000,
  });
}
