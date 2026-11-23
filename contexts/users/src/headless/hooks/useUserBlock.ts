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

const userBlockQueryKeys = {
  state: (origin: string | null, userId: string, scope: UserFlowScope) =>
    [
      "users",
      "block",
      origin,
      userId,
      scope.walletAddress,
      scope.userId,
      scope.revision,
      scope.walletEpoch,
    ] as const,
};

/**
 * 屏蔽另一个用户（SIGLA-2088，两壳共用）。形状镜像 `useUserFollowing`：身份轴进 queryKey、凭据不进缓存、
 * 旧 hook 对象不能执行另一身份的意图。屏蔽成功后服务端已清掉双向关注，故同步作废关注状态与双方公开资料。
 */
export function useUserBlock(apiOrigin: string | null, userId: string, canRead: boolean) {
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
  const queryKey = userBlockQueryKeys.state(apiOrigin, userId, scope);
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- controller 不是数据维度；凭据不进缓存，当前流程的全部身份轴已在 key 内。
  const query = useQuery({
    queryKey,
    queryFn: () => readBlock(session, scope, userId),
    enabled,
    retry: false,
    networkMode: "always",
    staleTime: 0,
    gcTime: 0,
  });
  const mutation = useMutation({
    mutationFn: async (input: {
      scope: UserFlowScope;
      blocked: boolean;
      userId: string;
      apiOrigin: string | null;
    }) => {
      assertUserFlowScope(session, input.scope);
      const result = await (input.blocked
        ? session.blockUser(input.userId)
        : session.unblockUser(input.userId));
      assertUserFlowScope(session, input.scope);
      const writtenKey = userBlockQueryKeys.state(input.apiOrigin, input.userId, input.scope);
      await client.cancelQueries({ queryKey: writtenKey, exact: true });
      assertUserFlowScope(session, input.scope);
      client.setQueryData(writtenKey, result);
      // 屏蔽会清掉双向关注：关注状态、本人资料计数、双方公开资料都要重读。
      void client.invalidateQueries({
        queryKey: userFollowingQueryKeys.target(input.apiOrigin, input.userId),
      });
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

  async function change(blocked: boolean) {
    assertUserFlowScope(session, scope);
    const operationKey = `${userFlowScopeKey(scope)}|${apiOrigin}|${userId}`;
    if (!enabled || submitting.current.has(operationKey)) return;
    submitting.current.add(operationKey);
    try {
      await mutation.mutateAsync({ scope, blocked, userId, apiOrigin });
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
        queryFn: () => readBlock(session, scope, userId),
        staleTime: 0,
        retry: false,
        networkMode: "always",
        gcTime: 0,
      });
    },
    pending: currentMutation && mutation.isPending,
    error: currentMutation ? mutation.error : null,
    block: () => change(true),
    unblock: () => change(false),
  };
}

async function readBlock(session: UserSessionController, scope: UserFlowScope, userId: string) {
  assertUserFlowScope(session, scope);
  try {
    const state = await session.getBlock(userId);
    assertUserFlowScope(session, scope);
    return state;
  } catch (error) {
    if (userFlowScopeAfterRead(session, scope) === "changed")
      throw new UserSessionOperationError("superseded");
    throw error;
  }
}
