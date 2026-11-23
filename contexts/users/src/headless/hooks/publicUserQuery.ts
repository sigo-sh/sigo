import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";

import type { PublicUserApi } from "../../application/ports";
import type { FollowDirection } from "../../domain/user.types";
import { UserApiError } from "../../domain/userApiError";
import { userFollowingQueryKeys } from "./userFollowingQuery";

export interface PublicUserSource {
  readonly apiOrigin: string | null;
  readonly api: { forOrigin(origin: string): PublicUserApi };
}

/** 用户子树留给主页与关系列表共用；用户名解析独立，改名不会改变主页身份。 */
export const publicUserQueryKeys = {
  origin: (origin: string | null) => ["users", "public", origin] as const,
  user: (origin: string | null, userId: string) =>
    [...publicUserQueryKeys.origin(origin), "user", userId] as const,
  profile: (origin: string | null, userId: string) =>
    [...publicUserQueryKeys.user(origin, userId), "profile"] as const,
  follows: (origin: string | null, userId: string, direction: FollowDirection, limit: number) =>
    [...publicUserQueryKeys.user(origin, userId), direction, limit] as const,
  username: (origin: string | null, username: string | null) =>
    [...publicUserQueryKeys.origin(origin), "username", username] as const,
  address: (origin: string | null, address: string) =>
    [...publicUserQueryKeys.origin(origin), "address", address] as const,
  traders: (origin: string | null, query: string) =>
    [...publicUserQueryKeys.origin(origin), "traders", query] as const,
  recommendedTraders: (origin: string | null) =>
    [...publicUserQueryKeys.origin(origin), "traders", "recommended"] as const,
};

/** 主页、已加载关系列表和指向该用户的用户名查询共用同一刷新范围。 */
export async function invalidatePublicUsers(
  client: QueryClient,
  origin: string,
  userIds: readonly string[],
) {
  await Promise.all([
    ...userIds.map((id) =>
      client.invalidateQueries({ queryKey: publicUserQueryKeys.user(origin, id) }),
    ),
    client.invalidateQueries({
      queryKey: [...publicUserQueryKeys.origin(origin), "username"],
      predicate: (query) => {
        const data: unknown = query.state.data;
        return (
          typeof data === "object" &&
          data !== null &&
          "userId" in data &&
          typeof data.userId === "string" &&
          userIds.includes(data.userId)
        );
      },
    }),
  ]);
}

/** 公开用户缓存的壳入口：本人资料写入确认后，按 API 环境整片作废公开主页 / 关系列表 / 用户名解析。 */
export interface PublicUserCache {
  readonly invalidateOrigin: (origin: string | null) => Promise<void>;
}

export function usePublicUserCache(): PublicUserCache {
  const client = useQueryClient();
  return {
    invalidateOrigin: (origin) =>
      client.invalidateQueries({ queryKey: publicUserQueryKeys.origin(origin) }),
  };
}

/**
 * 公开资料的查询参数：单飞（`usePublicUserProfile`）与批量（`useQueries`，列表 / 提及候选）共用同一份缓存身份。
 * API provider 是注入端口，不进 key（环境与用户才是缓存身份）。
 */
export function publicUserProfileQueryOptions(
  source: PublicUserSource,
  userId: string,
  enabled = true,
) {
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- API provider 是注入端口；环境与目标才是缓存身份，实例不进 key。
  return {
    queryKey: publicUserQueryKeys.profile(source.apiOrigin, userId),
    queryFn: () => {
      if (!source.apiOrigin) throw new UserApiError("unavailable");
      if (!userId || userId.length > 128 || !/^[a-zA-Z0-9_-]+$/.test(userId))
        throw new UserApiError("not-found");
      return source.api.forOrigin(source.apiOrigin).getPublicProfile(userId);
    },
    retry: false,
    networkMode: "always" as const,
    enabled,
  };
}

export function usePublicUserProfile(source: PublicUserSource, userId: string, enabled = true) {
  const client = useQueryClient();
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- API provider 是注入端口；环境与目标才是缓存身份，实例不进 key。
  const query = useQuery(publicUserProfileQueryOptions(source, userId, enabled));
  return {
    data: query.data,
    error: query.error,
    isPending: query.isPending,
    isError: query.isError,
    isFetching: query.isFetching,
    refetch: async () => {
      await client.invalidateQueries({
        queryKey: userFollowingQueryKeys.target(source.apiOrigin, userId),
      });
      await client.invalidateQueries({
        queryKey: publicUserQueryKeys.user(source.apiOrigin, userId),
      });
    },
  };
}

/**
 * 地址身份反查（ADR-0251）：返回公开用户资料或 `null`（匿名地址）。
 * 反查失败按「无身份」处理，不把网络错误伪装成「这个地址是某人」。
 */
export function usePublicUserByAddress(source: PublicUserSource, address: string, enabled = true) {
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- API provider 是注入端口；环境与地址才是缓存身份。
  return useQuery({
    queryKey: publicUserQueryKeys.address(source.apiOrigin, address),
    queryFn: () => {
      if (!source.apiOrigin) throw new UserApiError("unavailable");
      if (!/^0x[0-9a-fA-F]{40}$/.test(address)) throw new UserApiError("validation");
      return source.api.forOrigin(source.apiOrigin).findPublicUserByAddress(address);
    },
    retry: false,
    networkMode: "always",
    enabled,
  });
}
