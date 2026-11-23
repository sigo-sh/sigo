// 公开群发现（SIGLA-2301，ADR-0284 §4 §5）：统一搜索的 Groups 分组、群目录、批量市场群。
// 三个都是公开读（未登录也能看）；带会话时服务端顺带标「已加入」。
import { useQuery } from "@tanstack/react-query";

import {
  GROUP_SEARCH_MIN_QUERY_LENGTH,
  MARKET_GROUP_PREVIEW_CACHE_SECONDS,
  type GroupDirectoryResponse,
  type GroupDiscoveryEntry,
  type GroupSearchResponse,
  type MarketGroupsResponse,
} from "../../domain/value-objects/groupProtocol";
import { useSocialRuntime } from "../socialRuntime";
import { useDebounced } from "../useDebounced";

/** 搜索防抖：与交易员搜索同档（300ms）。 */
const SEARCH_DEBOUNCE_MS = 300;

export function groupSearchKey(query: string) {
  return ["group-search", query] as const;
}

export function groupDirectoryKey() {
  return ["group-directory"] as const;
}

export function marketGroupsKey(markets: readonly string[]) {
  return ["market-groups", markets.join(",")] as const;
}

export interface GroupSearchResult {
  readonly status: "idle" | "loading" | "ready" | "error";
  readonly items: readonly GroupDiscoveryEntry[];
}

/** 群搜索（ADR-0284 §4）：空查询 / 少于 2 字符不发请求。 */
export function useGroupSearch(query: string, enabled = true): GroupSearchResult {
  const groups = useSocialRuntime().groups;
  const normalized = query.trim();
  const debounced = useDebounced(normalized, SEARCH_DEBOUNCE_MS);
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- 群聊客户端是装配根注入的 runtime 常量，不是数据维度；实例不进 key。
  const result = useQuery({
    queryKey: groupSearchKey(debounced),
    queryFn: (): Promise<GroupSearchResponse> => {
      if (groups === null) throw new Error("group client missing");
      return groups.http.searchGroups(debounced);
    },
    enabled: enabled && groups !== null && [...debounced].length >= GROUP_SEARCH_MIN_QUERY_LENGTH,
    retry: false,
    staleTime: 30_000,
    placeholderData: (previous) => previous,
  });
  if (groups === null || [...debounced].length < GROUP_SEARCH_MIN_QUERY_LENGTH)
    return { status: "idle", items: [] };
  return {
    status: result.data !== undefined ? "ready" : result.isError ? "error" : "loading",
    items: result.data?.items ?? [],
  };
}

export interface GroupDirectoryResult {
  readonly status: "loading" | "ready" | "error";
  readonly directory: GroupDirectoryResponse | null;
  readonly reload: () => void;
}

/** 群目录（ADR-0284 §5）：官方 / 热门市场 / 社区；「我的市场」由壳调 {@link useMarketGroups}。 */
export function useGroupDirectory(enabled = true): GroupDirectoryResult {
  const groups = useSocialRuntime().groups;
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- 群聊客户端是装配根注入的 runtime 常量，不是数据维度；实例不进 key。
  const query = useQuery({
    queryKey: groupDirectoryKey(),
    queryFn: () => {
      if (groups === null) throw new Error("group client missing");
      return groups.http.groupDirectory();
    },
    enabled: enabled && groups !== null,
    retry: false,
    staleTime: 30_000,
  });
  return {
    status: query.data !== undefined ? "ready" : query.isError ? "error" : "loading",
    directory: query.data ?? null,
    reload: () => void query.refetch(),
  };
}

export interface MarketGroupsResult {
  readonly status: "idle" | "loading" | "ready" | "error";
  readonly items: MarketGroupsResponse["items"];
}

/** 批量市场群（ADR-0284 §5「我的市场」）：一次 ≤ 20 个，响应不含消息。 */
export function useMarketGroups(markets: readonly string[], enabled = true): MarketGroupsResult {
  const groups = useSocialRuntime().groups;
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- 群聊客户端是装配根注入的 runtime 常量，不是数据维度；实例不进 key。
  const query = useQuery({
    queryKey: marketGroupsKey(markets),
    queryFn: (): Promise<MarketGroupsResponse> => {
      if (groups === null) throw new Error("group client missing");
      return groups.http.marketGroups(markets);
    },
    enabled: enabled && groups !== null && markets.length > 0,
    retry: false,
    staleTime: MARKET_GROUP_PREVIEW_CACHE_SECONDS * 1000,
  });
  if (markets.length === 0) return { status: "idle", items: [] };
  return {
    status: query.data !== undefined ? "ready" : query.isError ? "error" : "loading",
    items: query.data?.items ?? [],
  };
}
