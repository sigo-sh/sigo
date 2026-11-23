// Sigla 系统通知通道（SIGLA-2329）：申诉结果 / 举报结果的通知列表与未读数。不挂在群里，壳放在通知入口。
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";

import type { SocialSystemNotificationView } from "../../domain/value-objects/groupProtocol";
import { useSocialRuntime } from "../socialRuntime";

export function systemNotificationsKey(userId: string | null) {
  return ["social-system-notifications", userId] as const;
}

export interface SystemNotifications {
  readonly notifications: readonly SocialSystemNotificationView[];
  readonly unreadCount: number;
  readonly isLoading: boolean;
  readonly hasMore: boolean;
  readonly loadMore: () => void;
  /** 标已读；不传 = 全部。 */
  readonly markRead: (notificationIds?: readonly string[]) => Promise<void>;
}

export function useSystemNotifications(
  userId: string | null,
  enabled: boolean,
): SystemNotifications {
  const groups = useSocialRuntime().groups;
  const client = useQueryClient();
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- 群聊客户端是装配根注入的 runtime 常量，不是数据维度；实例不进 key。
  const list = useInfiniteQuery({
    queryKey: systemNotificationsKey(userId),
    queryFn: ({ pageParam }) => {
      if (groups === null) throw new Error("group client missing");
      return groups.http.systemNotifications(pageParam);
    },
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
    enabled: groups !== null && userId !== null && enabled,
    retry: false,
  });
  const read = useMutation({
    mutationFn: (ids: readonly string[]) => {
      if (groups === null) throw new Error("group client missing");
      return groups.http.markSystemNotificationsRead(ids);
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: systemNotificationsKey(userId) });
    },
  });
  const pages = list.data?.pages ?? [];
  return {
    notifications: pages.flatMap((page) => page.notifications),
    unreadCount: pages[0]?.unreadCount ?? 0,
    isLoading: list.isLoading,
    hasMore: list.hasNextPage,
    loadMore: () => {
      if (list.hasNextPage && !list.isFetchingNextPage) void list.fetchNextPage();
    },
    markRead: async (ids = []) => {
      await read.mutateAsync(ids);
    },
  };
}
