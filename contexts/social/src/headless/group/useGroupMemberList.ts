// 群成员列表（SIGLA-2329）：走 SOCIAL_DB 成员投影的分页读，每页 50；带搜索词 = 用户名前缀搜索。
// 管理面板 / 设置屏的 Members 分区用它替代 `useGroupAdmin.members`（那份只有首页）。
import { useInfiniteQuery } from "@tanstack/react-query";

import type { GroupMemberView } from "../../domain/value-objects/groupProtocol";
import { useSocialRuntime } from "../socialRuntime";
import { groupMembersKey } from "./useGroupAdmin";

export interface GroupMemberList {
  readonly members: readonly GroupMemberView[];
  /** 浏览模式首页带回的 staff 人数（搜索时 null）。 */
  readonly staffCount: number | null;
  readonly isLoading: boolean;
  readonly hasMore: boolean;
  readonly loadMore: () => void;
}

/** `query` 为空 = 按角色浏览；非空 = 用户名前缀搜索（壳自己做输入防抖）。 */
export function useGroupMemberList(
  groupId: string,
  query: string,
  enabled: boolean,
): GroupMemberList {
  const groups = useSocialRuntime().groups;
  const trimmed = query.trim();
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- 群聊客户端是装配根注入的 runtime 常量，不是数据维度；实例不进 key。
  const list = useInfiniteQuery({
    // 与 `useGroupAdmin` 共用前缀：任免 / 处置后的失效会把这里一起重拉。
    queryKey: [...groupMembersKey(groupId), "list", trimmed] as const,
    queryFn: ({ pageParam }) => {
      if (groups === null) throw new Error("group client missing");
      return groups.http.members(groupId, {
        ...(trimmed === "" ? {} : { query: trimmed }),
        ...(pageParam === null ? {} : { cursor: pageParam }),
      });
    },
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
    enabled: groups !== null && enabled && groupId !== "",
    retry: false,
  });
  const pages = list.data?.pages ?? [];
  return {
    members: pages.flatMap((page) => page.members),
    staffCount: trimmed === "" ? (pages[0]?.staffCount ?? null) : null,
    isLoading: list.isLoading,
    hasMore: list.hasNextPage,
    loadMore: () => {
      if (list.hasNextPage && !list.isFetchingNextPage) void list.fetchNextPage();
    },
  };
}
