// 我的屏蔽列表读面（SIGLA-2306）：群消息折叠按发送者判定，判定只在客户端渲染，不进群 DO 的发送路径。
import { useQuery } from "@tanstack/react-query";

import { useSocialRuntime } from "../socialRuntime";

export function blockedIdsKey(userId: string | null) {
  return ["social", "blocked-ids", userId] as const;
}

/** 我屏蔽的用户 ID（30 秒新鲜度；屏蔽 / 解除后下次进群页会刷新）。 */
export function useMyBlockedIds(userId: string | null): ReadonlySet<string> {
  const runtime = useSocialRuntime();
  const dm = runtime.dm;
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- 社交客户端是装配根注入的 runtime 常量，不是数据维度；实例不进 key。
  const query = useQuery({
    queryKey: blockedIdsKey(userId),
    queryFn: () => {
      if (dm === null) throw new Error("social client missing");
      return dm.http.blockedIds();
    },
    enabled: userId !== null && dm !== null,
    staleTime: 30_000,
    retry: false,
  });
  return new Set(query.data ?? []);
}
