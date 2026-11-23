import { useInfiniteQuery, useQueryClient, type InfiniteData } from "@tanstack/react-query";

import type { FollowDirection, FollowPage } from "../../domain/user.types";
import { UserApiError } from "../../domain/userApiError";
import { isPubliclyVisible } from "../../domain/userRules";
import {
  invalidatePublicUsers,
  publicUserQueryKeys,
  type PublicUserSource,
} from "./publicUserQuery";
import { useUserProfile } from "./useUserSession";

const PAGE_SIZE = 20;

function selectItems(data: InfiniteData<FollowPage, string | null>) {
  const seen = new Set<string>();
  const items = data.pages
    .flatMap((page) => page.items)
    .filter((item) => {
      if (seen.has(item.user.userId)) return false;
      seen.add(item.user.userId);
      return true;
    });
  return { ...data, items };
}

export function usePublicUserFollows(
  source: PublicUserSource,
  userId: string,
  direction: FollowDirection,
  enabled = true,
) {
  const client = useQueryClient();
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- provider 是注入端口；公开查询的环境、用户、方向与页大小已完整进入 key。
  const query = useInfiniteQuery({
    queryKey: publicUserQueryKeys.follows(source.apiOrigin, userId, direction, PAGE_SIZE),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => {
      if (!source.apiOrigin) throw new UserApiError("unavailable");
      if (!/^[a-zA-Z0-9_-]{1,128}$/.test(userId)) throw new UserApiError("not-found");
      return source.api
        .forOrigin(source.apiOrigin)
        .listFollows(userId, direction, pageParam, PAGE_SIZE);
    },
    getNextPageParam: (page) => page.nextCursor,
    select: selectItems,
    enabled,
    retry: false,
    networkMode: "always",
    refetchOnWindowFocus: true,
    refetchOnMount: "always",
  });
  return {
    data: query.data,
    error: query.error,
    isPending: query.isPending,
    isError: query.isError,
    isFetching: query.isFetching,
    isRefetching: query.isRefetching,
    isFetchNextPageError: query.isFetchNextPageError,
    isFetchingNextPage: query.isFetchingNextPage,
    hasNextPage: query.hasNextPage,
    refresh: () =>
      source.apiOrigin
        ? invalidatePublicUsers(client, source.apiOrigin, [userId])
        : query.refetch(),
    loadMore: () => query.fetchNextPage({ cancelRefetch: false }),
  };
}

/**
 * 当前登录用户自己的关注列表：资料未读到或未命名时不发请求（未命名的列表恒为 404 USER_NOT_FOUND，
 * 本人也不可能关注过谁），只在 `enabled` 且已命名时查。
 */
export function useOwnFollowing(source: PublicUserSource, enabled = true) {
  const { profile } = useUserProfile();
  const ownerId = profile !== null && isPubliclyVisible(profile) ? profile.userId : null;
  return usePublicUserFollows(source, ownerId ?? "", "following", enabled && ownerId !== null);
}
