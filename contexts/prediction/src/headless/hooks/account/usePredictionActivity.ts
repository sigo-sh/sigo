/**
 * usePredictionActivity — `PredictionAccount` 的活动流 + Load more（React Query 包 Data API `/activity`）。
 *
 * ⚠️ **本仓第一个 `useInfiniteQuery`**（无先例可抄）。选型理由：History **天然无界**
 * （实测某 whale 2000 行仅覆盖 **~2.4 小时**）⇒ 与持仓面「续拉至不满握全集」的策略**必须不同**：
 * 那里全集是有界的（撞顶才是异常），这里全集**根本不该被拉完**。
 * 备选是自己攒 `offset` + `useQuery` + 手动 concat——那等于把 `useInfiniteQuery` 重写一遍
 * （页缓存 / 竞态 / `isFetchingNextPage` 全要自己管），故用官方的。
 *
 * 🔴 分页判据用**服务端原始行数**（`rawCount`）而非过滤后的长度——见 `ActivityPage.rawCount`。
 */
import { useInfiniteQuery } from "@tanstack/react-query";

import type { PredictionActivity } from "../../../domain/entities/PredictionActivity";
import {
  ACTIVITY_PAGE_LIMIT,
  fetchActivity,
  type ActivityPage,
} from "../../../infrastructure/data-api/fetchActivity";

export interface UsePredictionActivityResult {
  /** 已取到的全部活动（各页拍平，时间倒序）。 */
  readonly activities: readonly PredictionActivity[];
  readonly isLoading: boolean;
  readonly isError: boolean;
  /** 还有下一页可取（判据 = 上一页的**原始**行数取满）。 */
  readonly hasNextPage: boolean;
  readonly isFetchingNextPage: boolean;
  readonly fetchNextPage: () => void;
  readonly refetch: () => void;
}

/**
 * @param account `PredictionAccount` 地址；`undefined` → **不发请求**（同 `usePredictionPositions`）。
 */
export function usePredictionActivity(account: string | undefined): UsePredictionActivityResult {
  const query = useInfiniteQuery<ActivityPage, Error, ActivityPage[], readonly unknown[], number>({
    queryKey: ["prediction", "activity", account ?? null],
    queryFn: ({ pageParam, signal }) =>
      fetchActivity({ account: account!, offset: pageParam, signal }),
    initialPageParam: 0,
    // 🔴 用 `rawCount` 判到底：过滤后的长度会让 Load more 提前消失（静默截断历史）。
    getNextPageParam: (lastPage, allPages) =>
      lastPage.rawCount < ACTIVITY_PAGE_LIMIT ? undefined : allPages.length * ACTIVITY_PAGE_LIMIT,
    enabled: account !== undefined,
    // History 是既成事实（已发生的成交/兑付），不随行情动 ⇒ **不定时重拉**
    // （对比持仓面的 15s：那里的 `curPrice` 随中价动）。
    staleTime: 60_000,
    select: (data) => data.pages,
  });

  return {
    activities: (query.data ?? []).flatMap((page) => page.activities),
    isLoading: query.isLoading,
    isError: query.isError,
    hasNextPage: query.hasNextPage,
    isFetchingNextPage: query.isFetchingNextPage,
    fetchNextPage: () => void query.fetchNextPage(),
    refetch: () => void query.refetch(),
  };
}
