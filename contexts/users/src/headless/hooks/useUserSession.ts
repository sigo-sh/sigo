import { useEffect, useRef, useSyncExternalStore } from "react";
import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationResult,
} from "@tanstack/react-query";

import {
  assertUserFlowScope,
  userFlowScopeAfterRead,
  userFlowScopeKey,
  userFlowScopeOf,
  type UserFlowScope,
} from "../../application/session/userFlowScope";
import {
  userProfileIdentityOf,
  userProfileQueryKey,
  type UserProfileIdentity,
} from "../../application/session/userProfileQuery";
import type {
  UserProfileCheck,
  UserSessionController,
  UserSessionErrorKind,
  UserSessionSnapshot,
} from "../../application/session/userSessionController";
import type { ProfileUpdate, UsernameAvailability, UserProfile } from "../../domain/user.types";
import { userApiErrorKindOf } from "../../domain/userApiError";
import { UserSessionOperationError } from "../../domain/userSessionError";
import { useUserRuntime } from "../providers/userRuntimeSlot";
import { invalidatePublicUsers } from "./publicUserQuery";

export {
  sameUserProfileIdentity,
  userProfileIdentityOf,
  userProfileQueryKey,
  userProfileQueryKeyMatchesWallet,
  type UserProfileIdentity,
} from "../../application/session/userProfileQuery";
export {
  assertUserFlowScope,
  sameUserFlowScope,
  userFlowScopeAfterRead,
  userFlowScopeKey,
  userFlowScopeOf,
  type UserFlowScope,
} from "../../application/session/userFlowScope";

/** 当前钱包的用户会话快照。身份 / 会话一换，引用即换（`useSyncExternalStore` 契约）。 */
export function useUserSession(): UserSessionSnapshot {
  const { session } = useUserRuntime();
  return useSyncExternalStore(
    (listener) => session.subscribe(listener),
    () => session.snapshot(),
  );
}

/** 身份作用域（给 1632/1633 的容器与「切钱包即离开」判据）；不含 token。 */
export interface UserWalletScope {
  readonly walletAddress: string | null;
  readonly walletEpoch: number;
  readonly revision: number;
  readonly userId: string | null;
}

export function useUserWalletScope(): UserWalletScope {
  const snapshot = useUserSession();
  return {
    walletAddress: snapshot.walletAddress,
    walletEpoch: snapshot.walletEpoch,
    revision: snapshot.revision,
    userId: snapshot.userId,
  };
}

/**
 * 当前会话的流程作用域 key（含 revision）：壳拿它当 React `key`，会话一换（切钱包 / 重新登录 / 退出）
 * 子树即重挂，旧流程的本地状态不带到新会话。
 */
export function useUserFlowScopeKey(): string {
  return userFlowScopeKey(userFlowScopeOf(useUserSession()));
}

/**
 * 当前会话的流程作用域（非 secret）：壳在渲染期取它作「本次流程属于谁」的凭据，
 * 回调里再与 controller 的实时 scope 比对（比对走 `/shell` 的 `sameUserFlowScope`）。
 */
export function useUserFlowScope(): UserFlowScope {
  return userFlowScopeOf(useUserSession());
}

/** 当前会话的已验证身份（本人资料 queryKey 的输入）；未登录 / 恢复中为 null。 */
export function useUserProfileIdentity(): UserProfileIdentity | null {
  return userProfileIdentityOf(useUserSession());
}

export interface UserProfileRead {
  readonly profile: UserProfile | null;
  readonly error: UserSessionErrorKind | null;
  /** 有旧资料但最近一次刷新失败：只读展示 + 未刷新提示。 */
  readonly stale: boolean;
  readonly loading: boolean;
  readonly refreshing: boolean;
  readonly refresh: () => Promise<void>;
}

/**
 * 本人资料读（非 HL HTTP，走 React Query 的 queryFn）。
 *
 * - token / revision 不进 queryKey / variables；queryFn 由 controller 按当前身份取 token；
 * - 同次 App、同钱包同环境同 userId 的资料在 A→B→A 后仍命中内存缓存（不落盘）；
 * - 临时失败时 React Query 保留上一份 `data`，`stale` 为真，UI 只读展示并给重试；
 * - 明确 401 / 身份错配由 controller 清会话，query 随之 disabled 并被清理。
 */
export function useUserProfile(): UserProfileRead {
  const { session } = useUserRuntime();
  const snapshot = useUserSession();
  const queryClient = useQueryClient();
  const scope = userFlowScopeOf(snapshot);
  const identity = userProfileIdentityOf(snapshot);
  const queryKey = identity === null ? null : userProfileQueryKey(identity);
  // 普通切钱包 / 登录 / 退出只作废旧在途读，保留已加载资料（revert 不删 data）；
  // 不把 revision 放进 key，也不顺手清 B / 新 A 的缓存。
  const scopeKey = userFlowScopeKey(scope);
  const previousScope = useRef<{ key: string; identity: UserProfileIdentity | null }>({
    key: scopeKey,
    identity,
  });
  useEffect(() => {
    const previous = previousScope.current;
    previousScope.current = { key: scopeKey, identity };
    if (previous.key === scopeKey || previous.identity === null) return;
    void queryClient.cancelQueries(
      { queryKey: userProfileQueryKey(previous.identity), exact: true },
      { revert: true },
    );
  }, [identity, queryClient, scopeKey]);

  // token / controller 刻意不进 queryKey（不是数据维度）：queryFn 在调用时从当前会话取 token，
  // 身份维度已由 apiOrigin + walletAddress + userId 表达；revision 不进 key（Q15 保留同身份资料）。
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- controller 不是数据维度，token 禁止进 key
  const query = useQuery({
    queryKey: queryKey ?? (["users", "me", "inactive"] as const),
    queryFn: async () => {
      // 发请求前：旧 A 的 queryFn 在 controller 已切 B 时不能拿 B 的 token 读 A 意图。
      assertUserFlowScope(session, scope);
      try {
        const profile = await session.readProfile();
        // await 之后：A→B→A 同 key 不同 revision 也不能把旧结果发布成新会话资料。
        assertUserFlowScope(session, scope);
        return profile;
      } catch (error) {
        // 当前会话的 401 保留 unauthorized 语义；其他身份变化一律 superseded，不发布旧错误。
        if (userFlowScopeAfterRead(session, scope) === "changed")
          throw new UserSessionOperationError("superseded");
        throw error;
      }
    },
    enabled: queryKey !== null,
    // 重试由用户主动发起；临时失败不能自动把资料刷成成功或失败终态。
    retry: false,
    staleTime: 0,
    // Q15：同一次 App 内、同钱包同环境同 userId 的资料要能跨 A→B→A 继续只读展示。
    // queryKey 不含 revision，故这里不会随会话版本堆积条目；明确的退出 / 失效 / 移除
    // 由 `useUserProfileCacheSync` 精确清掉该身份，而不是靠 gc 计时器兜底。
    gcTime: Infinity,
    refetchOnWindowFocus: false,
  });

  const paused = query.fetchStatus === "paused";
  return {
    profile: query.data ?? null,
    // 离线暂停不会变成 `error`：按临时失败处理，有旧资料只读展示，无资料显示重试。
    error: query.error !== null ? errorKindOf(query.error) : paused ? "network" : null,
    stale: (query.isError || paused) && query.data !== undefined,
    loading: queryKey !== null && query.isPending && !paused,
    refreshing: query.isFetching && query.data !== undefined,
    refresh: async () => {
      assertUserFlowScope(session, scope);
      await query.refetch();
    },
  };
}

export interface UserSessionActions {
  readonly login: (signal?: AbortSignal) => Promise<void>;
  /** 读安全存储失败 / API 环境恢复后的显式重试。 */
  readonly retrySession: () => Promise<void>;
  /** 退出当前钱包在本设备的资料登录（本机完成后立即返回，远端后台撤销）。 */
  readonly signOut: () => Promise<void>;
  /** 不确定写结果时按当前身份回读 /me（SIGLA-1633 的直接回读）。 */
  readonly readCurrentProfile: () => Promise<UserProfile>;
  /** 1632 的「核对」：401 显式投影为 `sessionExpired`，不并成通用失败。 */
  readonly readCurrentProfileCheck: () => Promise<UserProfileCheck>;
}

export function useUserSessionActions(): UserSessionActions {
  const { session } = useUserRuntime();
  const snapshot = useUserSession();
  const queryClient = useQueryClient();
  const scope = userFlowScopeOf(snapshot);
  const identity = userProfileIdentityOf(snapshot);
  return {
    // login / retry 会合法改变 revision / status：只做前置校验，成功后的新 scope 不是失败。
    login: async (signal) => {
      assertUserFlowScope(session, scope);
      await session.login(signal);
    },
    retrySession: async () => {
      assertUserFlowScope(session, scope);
      await session.retrySession();
    },
    // signOut 也会改变 revision：前置校验；本机清理成功后不再拿新 scope 判「退出失败」。
    signOut: async () => {
      assertUserFlowScope(session, scope);
      await session.signOut();
      if (identity !== null && !session.snapshot().sessionPresent) {
        queryClient.removeQueries({
          queryKey: userProfileQueryKey(identity),
          exact: true,
        });
      }
    },
    readCurrentProfile: async () => {
      assertUserFlowScope(session, scope);
      try {
        const profile = await session.readProfile();
        assertUserFlowScope(session, scope);
        return profile;
      } catch (error) {
        if (userFlowScopeAfterRead(session, scope) === "changed")
          throw new UserSessionOperationError("superseded");
        throw error;
      }
    },
    readCurrentProfileCheck: async () => {
      assertUserFlowScope(session, scope);
      const check = await session.readProfileForCheck();
      // 当前会话的 401 保留 sessionExpired；旧 A 的晚 401 / 旧结果不得投到 B 或新 A。
      if (userFlowScopeAfterRead(session, scope) === "changed")
        throw new UserSessionOperationError("superseded");
      return check;
    },
  };
}

/**
 * 把 useMutation 的结果包成「绑定本 render scope」的版本。
 *
 * Tanstack 的 MutationObserver 在 pending 时会用新 render 的 options 覆盖当前 mutation；
 * 直接持有旧 hook 返回对象再调 mutate/mutateAsync，可能用 B 的 mutationFn/onSuccess 执行 A 意图。
 * 这里在调用入口先核对本 render 的 scope，旧对象在 B / A→B→A 后一律拒绝。
 */
function scopeBoundMutation<TData, TError, TVariables>(
  mutation: UseMutationResult<TData, TError, TVariables>,
  session: UserSessionController,
  scope: UserFlowScope,
): UseMutationResult<TData, TError, TVariables> {
  return {
    ...mutation,
    mutate: (variables, options) => {
      try {
        assertUserFlowScope(session, scope);
      } catch {
        return;
      }
      mutation.mutate(variables, options);
    },
    mutateAsync: async (variables, options) => {
      assertUserFlowScope(session, scope);
      return mutation.mutateAsync(variables, options);
    },
  };
}

/** 昵称 / 头像保存（SIGLA-1633）：成功后把经身份核验的资料写回 React Query 缓存。 */
export function useUpdateUserProfileMutation() {
  const { session } = useUserRuntime();
  const snapshot = useUserSession();
  const queryClient = useQueryClient();
  const scope = userFlowScopeOf(snapshot);
  const identity = userProfileIdentityOf(snapshot);
  const mutation = useMutation({
    // 缓存写回放在 mutationFn 内：Tanstack 会在 pending 时用新 render 的 options 覆盖
    // onSuccess；onSuccess 里的 B 闭包会把旧 A 请求的返回写进 B。这里用**发起时**的
    // scope/identity 在 await 后核对并决定目标 cache。
    mutationFn: async (update: ProfileUpdate) => {
      assertUserFlowScope(session, scope);
      const profile = await session.updateProfile(update);
      assertUserFlowScope(session, scope);
      if (identity !== null) {
        queryClient.setQueryData(userProfileQueryKey(identity), profile);
        void invalidatePublicUsers(queryClient, identity.apiOrigin, [identity.userId]);
      }
      return profile;
    },
  });
  return scopeBoundMutation(mutation, session, scope);
}

/** 头像上传 / 移除（SIGLA-1935）：`null` = 移除；成功后把经身份核验的资料写回缓存，口径同昵称保存。 */
export function useSetUserAvatarMutation() {
  const { session } = useUserRuntime();
  const snapshot = useUserSession();
  const queryClient = useQueryClient();
  const scope = userFlowScopeOf(snapshot);
  const identity = userProfileIdentityOf(snapshot);
  const mutation = useMutation({
    mutationFn: async (image: Blob | null) => {
      assertUserFlowScope(session, scope);
      const profile = await session.setAvatar(image);
      assertUserFlowScope(session, scope);
      if (identity !== null) {
        queryClient.setQueryData(userProfileQueryKey(identity), profile);
        void invalidatePublicUsers(queryClient, identity.apiOrigin, [identity.userId]);
      }
      return profile;
    },
  });
  return scopeBoundMutation(mutation, session, scope);
}

/** 用户名保存（SIGLA-1632）：成功后把经身份核验的资料写回 React Query 缓存。 */
export function useSetUsernameMutation() {
  const { session } = useUserRuntime();
  const snapshot = useUserSession();
  const queryClient = useQueryClient();
  const scope = userFlowScopeOf(snapshot);
  const identity = userProfileIdentityOf(snapshot);
  const mutation = useMutation({
    mutationFn: async (username: string) => {
      assertUserFlowScope(session, scope);
      const profile = await session.setUsername(username);
      assertUserFlowScope(session, scope);
      if (identity !== null) {
        queryClient.setQueryData(userProfileQueryKey(identity), profile);
        void invalidatePublicUsers(queryClient, identity.apiOrigin, [identity.userId]);
      }
      return profile;
    },
  });
  return scopeBoundMutation(mutation, session, scope);
}

/** 用户名占用查询（SIGLA-1632）：非预约，结果只作提示。 */
export function useCheckUsernameAvailability() {
  const { session } = useUserRuntime();
  const snapshot = useUserSession();
  const scope = userFlowScopeOf(snapshot);
  const mutation = useMutation({
    mutationFn: async (username: string): Promise<UsernameAvailability> => {
      assertUserFlowScope(session, scope);
      const availability = await session.checkUsernameAvailability(username);
      assertUserFlowScope(session, scope);
      return availability;
    },
  });
  return scopeBoundMutation(mutation, session, scope);
}

function errorKindOf(error: unknown): UserSessionErrorKind {
  if (!(error instanceof UserSessionOperationError)) return userApiErrorKindOf(error);
  switch (error.code) {
    case "storage":
    case "signer":
    case "identity-mismatch":
      return error.code;
    default:
      return "unknown";
  }
}
