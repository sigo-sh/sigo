// 群头拉取（ADR-0281 §5，SIGLA-2290）：列表可见时立即拉一次，之后每 20 秒；列表不可见 / 数据断就开始不了下一次。
// 用 React Query（非 HL HTTP 的既定路径）：`enabled` 一关轮询就停，回前台重新拉，不手写 setInterval。
import { useQuery } from "@tanstack/react-query";

import type { MarketDataDemand } from "@sigla/shared-kernel";

import {
  GROUP_HEADS_CACHE_SECONDS,
  type GroupHeadView,
} from "../../domain/value-objects/groupInboxProtocol";
import { useSocialRuntime } from "../socialRuntime";

/** 列表轮询节拍（ADR-0281 §5：立即一次，之后每 20 秒）。 */
export const GROUP_HEADS_POLL_MS = 20_000;

export function groupHeadsKey(userId: string | null) {
  return ["social-group-heads", userId] as const;
}

export interface GroupHeads {
  readonly heads: ReadonlyMap<string, GroupHeadView>;
  readonly isLoading: boolean;
}

const NO_HEADS: GroupHeads = { heads: new Map(), isLoading: false };

/**
 * 已加入群的群头。未登录 / 壳未接群聊 / 列表不可见 → 不发请求也不轮询（`isLoading` 恒 false）。
 * `visible` 由壳按「会话列表当前是否在眼前」给（web：栏展开 + 页在前台；mobile：tab 在前台且数据未断）。
 */
export function useGroupHeads(
  session: { readonly userId: string } | null | undefined,
  demand: MarketDataDemand,
  visible: boolean,
): GroupHeads {
  const runtime = useSocialRuntime();
  const groups = runtime.groups;
  const userId = session?.userId ?? null;
  const enabled = groups !== null && userId !== null && visible && demand.data;
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- 组聊客户端是装配根注入的 runtime 常量，不是数据维度。
  const query = useQuery({
    queryKey: groupHeadsKey(userId),
    queryFn: () => {
      if (groups === null) throw new Error("group client missing");
      return groups.http.heads();
    },
    enabled,
    // 群头自身在边缘缓存 5 秒；20 秒的拉取节拍是列表侧的取舍（ADR-0281 §5）。
    refetchInterval: enabled ? GROUP_HEADS_POLL_MS : false,
    staleTime: GROUP_HEADS_CACHE_SECONDS * 1000,
  });
  if (!enabled) return NO_HEADS;
  const heads = new Map<string, GroupHeadView>();
  for (const head of query.data?.groups ?? []) heads.set(head.groupId, head);
  return { heads, isLoading: query.isLoading };
}
