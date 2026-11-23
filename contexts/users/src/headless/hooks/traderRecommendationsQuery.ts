// 搜索空态的推荐交易员（SIGLA-2105）：server 复用 Leaderboard 缓存算出 30D 前 N，客户端只读。
// 推荐是公开读面，不需要会话；`enabled` 由壳按「搜索 tab 在场」传（失焦屏不取数，ADR-0130）。
import { useQuery } from "@tanstack/react-query";

import type { PublicUserApi } from "../../application/ports";
import type { TraderRecommendationRow } from "../../domain/user.types";
import { UserApiError } from "../../domain/userApiError";
import { publicUserQueryKeys } from "./publicUserQuery";

export interface TraderRecommendationSource {
  readonly apiOrigin: string | null;
  readonly api: { forOrigin(origin: string): PublicUserApi };
}

export interface TraderRecommendations {
  readonly rows: readonly TraderRecommendationRow[];
  readonly isFetching: boolean;
  readonly isError: boolean;
}

export function useTraderRecommendations(
  source: TraderRecommendationSource,
  enabled = true,
): TraderRecommendations {
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- API provider 是注入端口；环境才是缓存身份。
  const query = useQuery({
    queryKey: publicUserQueryKeys.recommendedTraders(source.apiOrigin),
    queryFn: () => {
      if (!source.apiOrigin) throw new UserApiError("unavailable");
      return source.api.forOrigin(source.apiOrigin).listRecommendedTraders();
    },
    enabled,
    retry: false,
    networkMode: "always",
    // 榜单 TTL 是分钟级；推荐无需比榜单更频繁。
    staleTime: 60_000,
  });
  return {
    rows: query.data ?? [],
    isFetching: query.isFetching,
    isError: query.isError,
  };
}
