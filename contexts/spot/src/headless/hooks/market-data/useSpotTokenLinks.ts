/**
 * useSpotTokenLinks(market) —— spot 市场头部「More Info」外链组（SIGLA-1268）。
 *
 * 镜像官方行为：无论 Spot Token Links 写死表是否已命中，都发起 `tokenAnnotation` 请求
 * （官方前端也是无条件发——只是当前全网全 token 都回 `null`，归并规则见
 * {@link resolveSpotTokenLinks}）。market 未就绪时不发请求。
 */
import { useQuery } from "@tanstack/react-query";

import type { SpotTokenLinks } from "@sigla/shared-kernel";

import { resolveSpotTokenLinks } from "../../../domain/calculators/resolveSpotTokenLinks";
import type { SpotMarket } from "../../../domain/entities/SpotMarket";
import { useSpotRuntime } from "../../providers/spotRuntimeSlot";

export function useSpotTokenLinks(market: SpotMarket | undefined): SpotTokenLinks | undefined {
  const runtime = useSpotRuntime();
  const tokenIdx = market?.tokenIdx;
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- runtime 与网络同寿（ADR-0019），repository 实例由 network 唯一决定，不进 key（ADR-0169）
  const { data } = useQuery({
    queryKey: ["spot", "tokenAnnotationLinks", runtime.network, tokenIdx],
    queryFn: async ({ signal }) =>
      (await runtime.info.getTokenAnnotationLinks(tokenIdx as number, signal)) ?? null,
    enabled: tokenIdx !== undefined,
    staleTime: 5 * 60_000,
  });
  if (market === undefined) return undefined;
  return resolveSpotTokenLinks(market.baseDisplayName, data ?? undefined);
}
