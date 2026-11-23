import { useQuery } from "@tanstack/react-query";

import { projectPerpCategories } from "../../../../infrastructure/catalog/perpCatalogDto";
import { usePerpsRuntime } from "../../../providers/perpsRuntimeSlot";

/**
 * HL builder 自报的 coin → category 原始映射查询；本边界不清洗 builder 文本。
 * 缓存单元是 wire tuple 表，map 经记忆化投影（ADR-0169）。
 */
export function usePerpCategories() {
  const { info, network } = usePerpsRuntime();
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- runtime 与网络同寿（ADR-0019），repository 实例由 network 唯一决定，不进 key（ADR-0169）
  return useQuery({
    queryKey: ["perps", "perpCategories", network],
    queryFn: () => info.getPerpCategories(),
    select: projectPerpCategories,
    staleTime: 5 * 60_000,
  });
}
