import { useQueryClient } from "@tanstack/react-query";

/**
 * vault 写动作（存取 / 创建）后的「写后回读」入口：回读全部 vault 读（列表 / 详情 / 个人 performance / equities）。
 * query key 是本 context 的实现细节，壳只说「刷 vault 读」，不手写 key（形制同 perps `useRefreshPerpsAccount`）。
 */
export function useRefreshVaultReads(): () => Promise<void> {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: ["vaults"] });
}
