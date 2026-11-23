/** 运营台举报 / 申诉的数据入口（SIGLA-2311 / SIGLA-2344）：队列、详情、认领、处置、复核。 */
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { opsApi, type OpsNamesWire, type ReportActionWire } from "../../platform/opsApi";

export type ReportStatusTab = "open" | "resolved" | "dismissed";

/** 已加载条数 < 总数 = 还有下一页（offset = 已加载条数）。 */
function nextOffsetOf<T>(
  pages: readonly { readonly total: number }[],
  itemsOf: (page: T) => number,
) {
  const loaded = pages.reduce((sum, page) => sum + itemsOf(page as T), 0);
  const total = pages.at(-1)?.total ?? 0;
  return loaded < total ? loaded : undefined;
}

function mergeNames(pages: readonly { readonly names: OpsNamesWire }[]): OpsNamesWire {
  return {
    users: Object.assign({}, ...pages.map((page) => page.names.users)) as OpsNamesWire["users"],
    groups: Object.assign({}, ...pages.map((page) => page.names.groups)) as OpsNamesWire["groups"],
    operators: Object.assign(
      {},
      ...pages.map((page) => page.names.operators),
    ) as OpsNamesWire["operators"],
  };
}

/** 举报队列（review B7）：按页加载（`fetchNextPage` = 加载更多），`total` 是该状态的真实总数。 */
export function useReportQueue(status: ReportStatusTab) {
  return useInfiniteQuery({
    queryKey: ["ops", "reports", status],
    queryFn: ({ pageParam }) => opsApi.reports(status, pageParam),
    initialPageParam: 0,
    getNextPageParam: (_last, pages) =>
      nextOffsetOf<(typeof pages)[number]>(pages, (page) => page.reports.length),
    select: (data) => ({
      reports: data.pages.flatMap((page) => page.reports),
      names: mergeNames(data.pages),
      total: data.pages.at(-1)?.total ?? 0,
    }),
    retry: false,
  });
}

export function useReportDetail(reportId: string) {
  return useQuery({
    queryKey: ["ops", "report", reportId],
    queryFn: () => opsApi.report(reportId),
    retry: false,
  });
}

export function useReportActions(reportId: string) {
  const client = useQueryClient();
  const invalidate = () => {
    void client.invalidateQueries({ queryKey: ["ops", "reports"] });
    void client.invalidateQueries({ queryKey: ["ops", "report", reportId] });
  };
  const claim = useMutation({
    mutationFn: () => opsApi.claimReport(reportId),
    onSettled: invalidate,
    retry: false,
  });
  const release = useMutation({
    mutationFn: () => opsApi.releaseReport(reportId),
    onSettled: invalidate,
    retry: false,
  });
  const act = useMutation({
    mutationFn: (action: ReportActionWire) => opsApi.actOnReport(reportId, action),
    onSettled: invalidate,
    retry: false,
  });
  const dismiss = useMutation({
    mutationFn: (note: string) => opsApi.resolveReport(reportId, "dismissed", note),
    onSettled: invalidate,
    retry: false,
  });
  return { claim, release, act, dismiss };
}

/** 队列行上的认领 / 释放（每行各自的 reportId）。 */
export function useReportClaim() {
  const client = useQueryClient();
  const invalidate = () => void client.invalidateQueries({ queryKey: ["ops", "reports"] });
  const claim = useMutation({
    mutationFn: (reportId: string) => opsApi.claimReport(reportId),
    onSettled: invalidate,
    retry: false,
  });
  const release = useMutation({
    mutationFn: (reportId: string) => opsApi.releaseReport(reportId),
    onSettled: invalidate,
    retry: false,
  });
  return { claim, release };
}

/** 申诉队列（review B7）：同举报队列，按页加载 + 真实总数。 */
export function useAppealQueue(status: "open" | "accepted" | "rejected") {
  return useInfiniteQuery({
    queryKey: ["ops", "appeals", status],
    queryFn: ({ pageParam }) => opsApi.appeals(status, pageParam),
    initialPageParam: 0,
    getNextPageParam: (_last, pages) =>
      nextOffsetOf<(typeof pages)[number]>(pages, (page) => page.appeals.length),
    select: (data) => ({
      appeals: data.pages.flatMap((page) => page.appeals),
      names: mergeNames(data.pages),
      total: data.pages.at(-1)?.total ?? 0,
      hiddenCount: data.pages.at(-1)?.hiddenCount ?? 0,
    }),
    retry: false,
  });
}

export function useAppealDetail(appealId: string) {
  return useQuery({
    queryKey: ["ops", "appeal", appealId],
    queryFn: () => opsApi.appeal(appealId),
    retry: false,
  });
}

export function useAppealDecision(appealId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { decision: "accepted" | "rejected"; reason: string }) =>
      opsApi.decideAppeal(appealId, input.decision, input.reason),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: ["ops", "appeals"] });
      void client.invalidateQueries({ queryKey: ["ops", "appeal", appealId] });
    },
    retry: false,
  });
}
