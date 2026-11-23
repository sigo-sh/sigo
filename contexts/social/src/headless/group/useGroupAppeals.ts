// 用户侧申诉（SIGLA-2311）：我的申诉列表 + 提交通知对应的处置申诉。
// 群通知的 `noticeId` 就是处置 ID；页面按它把通知与申诉状态对上，不额外改群视图协议。
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { GroupHttpFailure } from "../../application/ports/groupTransport";
import {
  GROUP_HTTP_ERRORS,
  type GroupAppealReviewView,
} from "../../domain/value-objects/groupProtocol";
import { useSocialRuntime } from "../socialRuntime";
import type { GroupActionError } from "./useGroupConversation";

export function groupAppealsKey(userId: string | null) {
  return ["group-appeals", userId] as const;
}

function errorCodeOf(error: unknown): GroupActionError {
  return error instanceof GroupHttpFailure &&
    (GROUP_HTTP_ERRORS as readonly string[]).includes(error.code)
    ? (error.code as GroupActionError)
    : "INTERNAL_ERROR";
}

export interface GroupAppealsState {
  readonly byDisposition: ReadonlyMap<string, "open" | "accepted" | "rejected">;
  readonly submit: (
    groupId: string,
    noticeId: string,
    message: string,
  ) => Promise<GroupActionError | null>;
  readonly submitting: boolean;
}
/** 我的申诉；`enabled=false` 时不发请求（未登录 / 无群页时不建读面）。 */
export function useGroupAppeals(userId: string | null, enabled: boolean): GroupAppealsState {
  const runtime = useSocialRuntime();
  const groups = runtime.groups;
  const client = useQueryClient();
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- 群客户端是装配根注入的 runtime 常量，不是数据维度；实例不进 key。
  const query = useQuery({
    queryKey: groupAppealsKey(userId),
    queryFn: () => {
      if (groups === null) throw new Error("group client missing");
      return groups.http.appeals(50);
    },
    enabled: enabled && groups !== null && userId !== null,
    retry: false,
  });
  const mutation = useMutation({
    mutationFn: async (input: {
      readonly groupId: string;
      readonly noticeId: string;
      readonly message: string;
    }) => {
      if (groups === null) throw new Error("group client missing");
      await groups.http.submitAppeal(input);
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: groupAppealsKey(userId) });
    },
    retry: false,
  });
  const byDisposition = new Map(
    (query.data?.appeals ?? []).map((appeal) => [appeal.dispositionId, appeal.status] as const),
  );
  return {
    byDisposition,
    submitting: mutation.isPending,
    submit: async (groupId, noticeId, message) => {
      try {
        await mutation.mutateAsync({ groupId, noticeId, message });
        return null;
      } catch (error) {
        return errorCodeOf(error);
      }
    },
  };
}

export interface GroupAppealReviewState {
  readonly appeals: readonly GroupAppealReviewView[];
  readonly loading: boolean;
  readonly deciding: string | null;
  readonly decide: (
    appealId: string,
    decision: "accepted" | "rejected",
    reason: string,
  ) => Promise<GroupActionError | null>;
}

/** 自建群 admin 的申诉队列（不能复核本人的处置，服务端判）。 */
export function useGroupAppealReview(
  userId: string | null,
  groupId: string,
  enabled: boolean,
): GroupAppealReviewState {
  const runtime = useSocialRuntime();
  const groups = runtime.groups;
  const client = useQueryClient();
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- 群客户端是装配根注入的 runtime 常量，不是数据维度；实例不进 key。
  const query = useQuery({
    queryKey: ["group-appeals-admin", userId, groupId],
    queryFn: () => {
      if (groups === null) throw new Error("group client missing");
      return groups.http.groupAppeals(groupId, "open", 50);
    },
    enabled: enabled && groups !== null && groupId !== "",
    retry: false,
  });
  const mutation = useMutation({
    mutationFn: async (input: {
      readonly appealId: string;
      readonly decision: "accepted" | "rejected";
      readonly reason: string;
    }) => {
      if (groups === null) throw new Error("group client missing");
      await groups.http.decideGroupAppeal(groupId, input.appealId, {
        decision: input.decision,
        reason: input.reason,
      });
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["group-appeals-admin", userId, groupId] });
    },
    retry: false,
  });
  return {
    appeals: query.data?.appeals ?? [],
    loading: query.isLoading,
    deciding: mutation.isPending ? (mutation.variables?.appealId ?? null) : null,
    decide: async (appealId, decision, reason) => {
      try {
        await mutation.mutateAsync({ appealId, decision, reason });
        return null;
      } catch (error) {
        return errorCodeOf(error);
      }
    },
  };
}
