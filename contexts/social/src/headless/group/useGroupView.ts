// 群视图（只读资料 + 我的角色）与退群（SIGLA-2334 mobile 群设置屏）：设置各子页不连分片 WS，
// 只读群视图查询（与群页同一 key，任一侧写后失效即两边同步）。
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { GroupHttpFailure } from "../../application/ports/groupTransport";
import {
  GROUP_HTTP_ERRORS,
  type GroupHttpError,
  type GroupView,
} from "../../domain/value-objects/groupProtocol";
import { useSocialRuntime } from "../socialRuntime";
import { groupViewKey, type GroupActionError } from "./useGroupConversation";

export interface GroupViewState {
  readonly status: "loading" | "ready" | "error";
  readonly group: GroupView | null;
  readonly reload: () => void;
  readonly leave: () => Promise<GroupActionError | null>;
}

export function useGroupView(userId: string | null, groupId: string): GroupViewState {
  const groups = useSocialRuntime().groups;
  const client = useQueryClient();
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- 群聊客户端是装配根注入的 runtime 常量，不是数据维度；实例不进 key。
  const view = useQuery({
    queryKey: groupViewKey(userId, groupId),
    queryFn: () => {
      if (groups === null) throw new Error("group client missing");
      return groups.http.view(groupId);
    },
    enabled: groups !== null && groupId !== "",
    retry: false,
  });
  const leave = useMutation({
    mutationFn: () => {
      if (groups === null) throw new Error("group client missing");
      return groups.http.leave(groupId);
    },
    onSuccess: () => client.invalidateQueries({ queryKey: groupViewKey(userId, groupId) }),
  });
  return {
    status: view.data !== undefined ? "ready" : view.isError ? "error" : "loading",
    group: view.data ?? null,
    reload: () => void view.refetch(),
    leave: async () => {
      try {
        await leave.mutateAsync();
        return null;
      } catch (error) {
        return error instanceof GroupHttpFailure &&
          (GROUP_HTTP_ERRORS as readonly string[]).includes(error.code)
          ? (error.code as GroupHttpError)
          : "INTERNAL_ERROR";
      }
    },
  };
}
