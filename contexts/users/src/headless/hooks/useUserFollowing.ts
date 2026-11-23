import { useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  assertUserFlowScope,
  sameUserFlowScope,
  userFlowScopeAfterRead,
  userFlowScopeKey,
  userFlowScopeOf,
  type UserFlowScope,
} from "../../application/session/userFlowScope";
import {
  userProfileIdentityOf,
  userProfileQueryKey,
} from "../../application/session/userProfileQuery";
import type { UserSessionController } from "../../application/session/userSessionController";
import { UserSessionOperationError } from "../../domain/userSessionError";
import { useUserRuntime } from "../providers/userRuntimeSlot";
import { invalidatePublicUsers } from "./publicUserQuery";
import { userFollowingQueryKeys } from "./userFollowingQuery";
import { useUserSession } from "./useUserSession";

/** 个性化关系只在当前流程内保留；revision / epoch 隔开 A→B→A 的迟到响应。 */
export function useUserFollowing(apiOrigin: string | null, userId: string, canRead: boolean) {
  const { session } = useUserRuntime();
  const snapshot = useUserSession();
  const scope = userFlowScopeOf(snapshot);
  const client = useQueryClient();
  const submitting = useRef(new Set<string>());
  const enabled =
    canRead &&
    snapshot.status === "ready" &&
    apiOrigin === scope.apiOrigin &&
    userId !== scope.userId;
  const queryKey = userFollowingQueryKeys.state(apiOrigin, userId, scope);
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- controller 不是数据维度；凭据不进缓存，当前流程的全部身份轴已在 key 内。
  const query = useQuery({
    queryKey,
    queryFn: () => readFollowing(session, scope, userId),
    enabled,
    retry: false,
    networkMode: "always",
    staleTime: 0,
    gcTime: 0,
  });
  const mutation = useMutation({
    mutationFn: async (input: {
      scope: UserFlowScope;
      following: boolean;
      userId: string;
      apiOrigin: string | null;
    }) => {
      assertUserFlowScope(session, input.scope);
      const result = await (input.following
        ? session.followUser(input.userId)
        : session.unfollowUser(input.userId));
      assertUserFlowScope(session, input.scope);
      const writtenKey = userFollowingQueryKeys.state(input.apiOrigin, input.userId, input.scope);
      // 先取消旧读再发布已确认结果，避免写入前发出的 GET 晚到覆盖新关系。
      await client.cancelQueries({ queryKey: writtenKey, exact: true });
      assertUserFlowScope(session, input.scope);
      client.setQueryData(writtenKey, result);
      const identity = userProfileIdentityOf(session.snapshot());
      if (identity)
        void client.invalidateQueries({ queryKey: userProfileQueryKey(identity), exact: true });
      if (input.apiOrigin && input.scope.userId)
        await invalidatePublicUsers(client, input.apiOrigin, [input.scope.userId, input.userId]);
      assertUserFlowScope(session, input.scope);
      return result;
    },
    retry: false,
    networkMode: "always",
    gcTime: 0,
  });
  const currentMutation =
    mutation.variables !== undefined &&
    mutation.variables.userId === userId &&
    mutation.variables.apiOrigin === apiOrigin &&
    sameUserFlowScope(mutation.variables.scope, scope);

  async function change(following: boolean) {
    // 旧 hook 对象不能借新 render 的 MutationObserver options 执行另一身份的意图。
    assertUserFlowScope(session, scope);
    const operationKey = `${userFlowScopeKey(scope)}|${apiOrigin}|${userId}`;
    if (!enabled || submitting.current.has(operationKey)) return;
    submitting.current.add(operationKey);
    try {
      await mutation.mutateAsync({ scope, following, userId, apiOrigin });
    } finally {
      submitting.current.delete(operationKey);
    }
  }

  return {
    query: { data: query.data, isError: query.isError, isFetching: query.isFetching },
    refresh: async () => {
      assertUserFlowScope(session, scope);
      if (!enabled) return;
      // eslint-disable-next-line @tanstack/query/exhaustive-deps -- controller 是注入端口；非 secret 流程身份和目标已完整进入 key，凭据禁止进入缓存键。
      await client.fetchQuery({
        queryKey,
        queryFn: () => readFollowing(session, scope, userId),
        staleTime: 0,
        retry: false,
        networkMode: "always",
        gcTime: 0,
      });
    },
    pending: currentMutation && mutation.isPending,
    error: currentMutation ? mutation.error : null,
    follow: () => change(true),
    unfollow: () => change(false),
  };
}

async function readFollowing(session: UserSessionController, scope: UserFlowScope, userId: string) {
  assertUserFlowScope(session, scope);
  try {
    const state = await session.getFollowing(userId);
    assertUserFlowScope(session, scope);
    return state;
  } catch (error) {
    if (userFlowScopeAfterRead(session, scope) === "changed")
      throw new UserSessionOperationError("superseded");
    throw error;
  }
}
