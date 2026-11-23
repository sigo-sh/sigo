/**
 * usePerpAnnotations —— perp 静态注解（category / displayName）map（perps ui）。
 * 经 React Query 拉 `getPerpAnnotations`（HL perpConciseAnnotations）；注解极少变，长缓存。
 * 返回 coin → PerpAnnotation，供 SymbolSelector 分类 tab 过滤与展示名。
 * 缓存单元是注解列表（wire DTO），map 经记忆化投影（ADR-0169）。
 */
import { useQuery } from "@tanstack/react-query";

import { demandQueryGates, type MarketDataDemand } from "@sigla/shared-kernel";

import type { PerpAnnotation } from "../../../../domain/entities/AssetCtx";
import { projectPerpAnnotations } from "../../../../infrastructure/catalog/perpCatalogDto";
import { usePerpsRuntime } from "../../../providers/perpsRuntimeSlot";

const EMPTY: ReadonlyMap<string, PerpAnnotation> = new Map();

export function usePerpAnnotations(demand: MarketDataDemand): ReadonlyMap<string, PerpAnnotation> {
  const { info, network } = usePerpsRuntime();
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- runtime 与网络同寿（ADR-0019），repository 实例由 network 唯一决定，不进 key（ADR-0169）
  const query = useQuery({
    queryKey: ["perps", "perpAnnotations", network],
    queryFn: () => info.getPerpAnnotations(),
    select: projectPerpAnnotations,
    ...demandQueryGates(demand, true),
    staleTime: 5 * 60_000,
    refetchInterval: 5 * 60_000,
  });
  return query.data ?? EMPTY;
}
