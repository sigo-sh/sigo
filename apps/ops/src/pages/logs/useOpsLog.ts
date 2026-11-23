import { useInfiniteQuery, useQuery } from "@tanstack/react-query";

import { opsApi, type OpsLogFilter } from "../../platform/opsApi";
import type { LogFilterState } from "./logView";

function wireFilter(filter: LogFilterState): OpsLogFilter {
  return {
    operatorId: filter.who === "anyone" ? "" : filter.who,
    targetId: filter.target,
    since: filter.range.since,
    until: filter.range.until,
  };
}

/** 审计（含按群键并入的群治理审计）：keyset 翻页，`nextBefore` 为空即到底。 */
export function useAuditLog(filter: LogFilterState) {
  const wire = wireFilter(filter);
  return useInfiniteQuery({
    queryKey: ["ops", "audit", wire],
    queryFn: ({ pageParam }) => opsApi.audit(wire, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextBefore,
  });
}

export function useAccessLog(filter: LogFilterState) {
  const wire = wireFilter(filter);
  return useInfiniteQuery({
    queryKey: ["ops", "access-log", wire],
    queryFn: ({ pageParam }) => opsApi.accessLog(wire, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextBefore,
  });
}

/** 目录卡片：「按人」下拉与显示名 / 角色（三个角色都能读）。 */
export function useOperatorCards() {
  return useQuery({
    queryKey: ["ops", "operator-cards"],
    queryFn: async () => (await opsApi.operatorCards()).operators,
    staleTime: 60_000,
  });
}
