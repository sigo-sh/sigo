import { useQuery, type UseQueryResult } from "@tanstack/react-query";

import type { KeyVault } from "../application/ports";
import type { VaultSecurityLevel } from "../domain/deviceSecurity";

export const vaultSecurityLevelQueryKey = ["wallet", "vault-security-level"] as const;

/**
 * 本机密钥包裹级别（设置页只读展示，SIGLA-1494）。设备属性、与当前账户无关；进程内不会变，读一次缓存到底。
 * 平台文案映射（iOS `tee` = Secure Enclave，Android StrongBox / TEE）归渲染壳。
 */
export function useVaultSecurityLevel(
  vault: Pick<KeyVault, "securityLevel">,
): UseQueryResult<VaultSecurityLevel> {
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- 金库是壳级单例、与进程同寿；本机级别才是查询身份，实例不进 key
  return useQuery({
    queryKey: vaultSecurityLevelQueryKey,
    queryFn: () => vault.securityLevel(),
    staleTime: Number.POSITIVE_INFINITY,
  });
}
