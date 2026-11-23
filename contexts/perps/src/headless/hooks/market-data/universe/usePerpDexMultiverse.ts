/**
 * 全 perp-dex multiverse 的**唯一**取数入口（ADR-0107 Addendum / SIGLA-438）。
 *
 * 市场投影与 collateral 投影共用这一条 query key——分成两条 key 时 React Query 不去重，
 * 257 个 DEX / 916 个资产的载荷会在启动时被完整下载两遍。
 *
 * 缓存单元是 wire DTO（JSON 往返安全，mobile 冷启可持久化恢复），key 维度是 `network` 而不是
 * repository 实例（ADR-0169）。实体经 `select` 交给记忆化投影：`select` 只是递送管道，真正的
 * 记忆化在 {@link projectPerpDexMultiverse} 的 WeakMap——同一 DTO 引用全局只构造一次实体。
 *
 * staleTime 取 60s（对齐 HL 的 `perpDexs` / `allPerpMetas` TTL）而非 `Infinity`：
 * `Infinity` 会把市场列表冻住，新上市市场永不出现；collateral 跟着多刷只是复用同一份
 * 本来就要刷的载荷，零额外请求。
 */
import { useQuery, type UseQueryResult } from "@tanstack/react-query";

import type { PerpDexMultiverse } from "../../../../domain/entities/PerpDexMultiverse";
import type { PerpMarket } from "../../../../domain/entities/PerpMarket";
import { projectPerpDexMultiverse } from "../../../../infrastructure/catalog/perpDexMultiverseDto";
import { usePerpsRuntime } from "../../../providers/perpsRuntimeSlot";

/** multiverse query key 前缀；按前缀匹配可命中全部网络的缓存。 */
export const PERP_DEX_MULTIVERSE_KEY = ["perps", "multiverse"] as const;

export function usePerpDexMultiverse(): UseQueryResult<PerpDexMultiverse> {
  const { info, network } = usePerpsRuntime();
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- runtime 与网络同寿（ADR-0019），repository 实例由 network 唯一决定，不进 key（ADR-0169）
  return useQuery({
    queryKey: [...PERP_DEX_MULTIVERSE_KEY, network],
    queryFn: () => info.getPerpDexMultiverseDto(),
    select: projectPerpDexMultiverse,
    staleTime: 60_000,
  });
}

/**
 * 某 perp market 的 dex 抵押币 token index 读投影（SIGLA-595 / 方案 2 的 index 侧）。
 *
 * 复用 `usePerpDexMultiverse` 那一次取数（collateralTokens map），零额外请求。
 * 主 dex key = `""`；HIP-3 key = dex 名。multiverse 未就绪或该 dex 缺席 → undefined，
 * 壳层据此 join spot tokens 出符号；解析不到就降级只显示 base 单位，不得臆造 USDC。
 *
 * `collateralToken` 的命名空间 = `spotMeta.tokens[].index`（SIGLA-706 spike 钉死），
 * 符号 = `spotMeta.tokens[index].name`。查 `tokens` 表，不是 `universe`。
 */
export function usePerpCollateralTokenIndex(market: PerpMarket | undefined): number | undefined {
  const { data } = usePerpDexMultiverse();
  if (market === undefined) return undefined;
  return data?.collateralTokens.get(market.perpDex ?? "");
}

/**
 * 全部 dex 的抵押币 token index 表（主 dex key = `""`，HIP-3 key = dex 名）——列表面（选择器行的
 * `-USDC` 计价后缀）一次拿全表，不逐行调 hook。同 {@link usePerpCollateralTokenIndex} 复用同一次取数；
 * multiverse 未就绪 → undefined，壳解析不到就不显示后缀，不得臆造 USDC。
 */
export function usePerpCollateralTokenIndexes(): ReadonlyMap<string, number> | undefined {
  return usePerpDexMultiverse().data?.collateralTokens;
}
