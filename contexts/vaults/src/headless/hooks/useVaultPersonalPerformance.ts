import { useQuery, type UseQueryResult } from "@tanstack/react-query";

import type { Address } from "@sigla/shared-kernel";

import {
  loadVaultPersonalPerformance,
  prepareVaultPersonalPerformanceRead,
} from "../../application/vaultReadProjection";
import type { VaultDetail, VaultPersonalPerformance } from "../../domain/Vault";
import { useVaultsRuntime } from "../providers/vaultsRuntimeSlot";

export function useVaultPersonalPerformance(
  detail: VaultDetail | null | undefined,
  user: Address | undefined,
): UseQueryResult<VaultPersonalPerformance | null, Error> {
  const runtime = useVaultsRuntime();
  const readPlan = prepareVaultPersonalPerformanceRead(detail, user);

  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- runtime 与 Provider 同寿；其余字段组成完整查询身份
  return useQuery({
    queryKey: [
      "vaults",
      "personalPerformance",
      readPlan.vaultAddress,
      user,
      detail,
      readPlan.startTime,
    ],
    queryFn: async () => {
      if (!readPlan.request) {
        throw new Error("useVaultPersonalPerformance: missing history identity");
      }
      return loadVaultPersonalPerformance(runtime, readPlan.request);
    },
    enabled: readPlan.enabled,
    staleTime: 60_000,
  });
}
