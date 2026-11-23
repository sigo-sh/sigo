/**
 * useUsdcRouting — HL `usdcRouting` 按方向默认 route 的读 hook（ADR-0145）。
 *
 * `initialData` 恒给 Legacy/Legacy 占位（`defaultUsdcRouting`）——`.data` 永远是已定义值，
 * 消费方（`getFundingRoutes` 的 `route` 默认参数）不需要额外的 loading 分支；读成功后
 * `.data` 原地刷新为按方向的真实默认。读失败不设 `.error`——本读的失败模式就是「按 Legacy
 * 处理」，不是需要壳报错阻断的那类读失败。
 */
import { useQuery, type DefinedUseQueryResult } from "@tanstack/react-query";

import { useCurrentNetwork, usePlatformRuntime } from "@sigla/runtime-registry";

import { defaultUsdcRouting, resolveUsdcRouting, type UsdcRouting } from "../../domain/usdcRouting";
import { useFundsIo } from "../providers/fundsIo";

export function useUsdcRouting(enabled = true): DefinedUseQueryResult<UsdcRouting, never> {
  const { network } = usePlatformRuntime();
  const currentNetwork = useCurrentNetwork();
  const io = useFundsIo();
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- io 是 FundsRuntime 注入的页面常量（同 network），不参与缓存身份
  return useQuery({
    queryKey: ["usdc-routing", currentNetwork] as const,
    queryFn: async ({ signal }): Promise<UsdcRouting> => {
      const wire = await io.readUsdcRouting(network, signal).catch(() => null);
      return resolveUsdcRouting(wire, network.isCctpFundingEnabled());
    },
    initialData: () => defaultUsdcRouting(network),
    // initialData 默认视作「刚取到」，staleTime 内不会背景刷新——但占位值必须立刻被真实读覆盖，
    // 故显式标记为纪元起点（恒陈旧），挂载即触发第一次真实请求。
    initialDataUpdatedAt: 0,
    enabled,
    staleTime: 60_000,
    refetchInterval: enabled ? 60_000 : false,
  });
}
