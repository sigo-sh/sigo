// 群管理面板的举报队列（ADR-0282 §5，SIGLA-2306）：moderator 及以上读本群队列并处置；
// scam / impersonation / illegal 只显示「已转运营复核」，不关单。
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { GroupHttpFailure } from "../../application/ports/groupTransport";
import { GROUP_HTTP_ERRORS, type GroupReportView } from "../../domain/value-objects/groupProtocol";
import { useSocialRuntime } from "../socialRuntime";
import type { GroupActionError } from "./useGroupConversation";

/** 本群全部举报分区（Open / Handled）的公共前缀：处置后一起失效。 */
export function groupReportsPrefixKey(userId: string | null, groupId: string) {
  return ["group-reports", userId, groupId] as const;
}

export function groupReportsKey(userId: string | null, groupId: string, status: string) {
  return [...groupReportsPrefixKey(userId, groupId), status] as const;
}

function errorCodeOf(error: unknown): GroupActionError {
  return error instanceof GroupHttpFailure &&
    (GROUP_HTTP_ERRORS as readonly string[]).includes(error.code)
    ? (error.code as GroupActionError)
    : "INTERNAL_ERROR";
}

export interface GroupReportsState {
  readonly reports: readonly GroupReportView[];
  readonly loading: boolean;
  readonly error: boolean;
  readonly resolving: string | null;
  readonly resolve: (
    reportId: string,
    status: "resolved" | "dismissed",
  ) => Promise<GroupActionError | null>;
  readonly reload: () => void;
}

/**
 * staff 的本群举报队列；`enabled=false` 时不发请求（非 staff 不建立读面）。
 * `status`：Open / Handled 两个分区（SIGLA-2329）；处置后两个分区一起失效。
 */
export function useGroupReports(
  userId: string | null,
  groupId: string,
  enabled: boolean,
  status: "open" | "handled" = "open",
): GroupReportsState {
  const runtime = useSocialRuntime();
  const groups = runtime.groups;
  const client = useQueryClient();
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- 群客户端是装配根注入的 runtime 常量，不是数据维度；实例不进 key。
  const query = useQuery({
    queryKey: groupReportsKey(userId, groupId, status),
    queryFn: () => {
      if (groups === null) throw new Error("group client missing");
      return groups.http.reports(groupId, status, 50);
    },
    enabled: enabled && groups !== null && groupId !== "",
    retry: false,
  });
  const mutation = useMutation({
    mutationFn: async (input: {
      readonly reportId: string;
      readonly status: "resolved" | "dismissed";
    }) => {
      if (groups === null) throw new Error("group client missing");
      await groups.http.resolveReport(groupId, input.reportId, input.status);
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: groupReportsPrefixKey(userId, groupId) });
    },
    retry: false,
  });
  return {
    reports: query.data?.reports ?? [],
    loading: query.isLoading,
    error: query.isError,
    resolving: mutation.isPending ? (mutation.variables?.reportId ?? null) : null,
    resolve: async (reportId, next) => {
      try {
        await mutation.mutateAsync({ reportId, status: next });
        return null;
      } catch (error) {
        return errorCodeOf(error);
      }
    },
    reload: () => void query.refetch(),
  };
}
