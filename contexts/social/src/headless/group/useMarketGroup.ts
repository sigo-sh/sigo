// 市场的自动群（SIGLA-2298，ADR-0280 §4 / ADR-0284 §1）：按市场找群（虚群 / 已落地 / 无群）+ 加入
// （虚群首次加入即落地）+ 嵌入预览（最新 3 条、在线数）。响应与身份无关，query key 不带用户；加入成功后
// 刷新本市场的状态，壳拿 groupId 进群页。
//
// 预览的拉取节拍是「可见时每 10 秒一次」：`visible` 由壳按「Chat 页签被选中 / 群卡滚进屏幕」给；
// React Query 的 `refetchInterval` 默认不在后台跑（web 的 focusManager 接 visibilitychange，
// mobile 壳把 AppState 桥进去），所以页面隐藏 / App 进后台时也会停。
import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { GroupHttpFailure } from "../../application/ports/groupTransport";
import {
  GROUP_HTTP_ERRORS,
  MARKET_GROUP_PREVIEW_CACHE_SECONDS,
  MARKET_GROUP_PREVIEW_POLL_MS,
  type GroupHttpError,
  type MarketGroupResponse,
  type MarketGroupState,
} from "../../domain/value-objects/groupProtocol";
import { useSocialRuntime } from "../socialRuntime";
import type { GroupActionError } from "./useGroupConversation";

export function marketGroupKey(market: string) {
  return ["market-group", market] as const;
}

export interface MarketGroupEntry {
  /** loading = 读群；error = 网络 / 服务错误（含 HL 元数据暂时读不到）。 */
  readonly status: "loading" | "ready" | "error";
  readonly group: MarketGroupResponse | null;
  readonly joining: boolean;
  /** 加入（虚群即落地）：成功回 groupId，失败回错误码（`USERNAME_REQUIRED` / `GROUP_ARCHIVED` …）。 */
  readonly join: () => Promise<{ readonly groupId: string } | { readonly error: GroupActionError }>;
  readonly reload: () => void;
}

function errorCodeOf(error: unknown): GroupActionError {
  return error instanceof GroupHttpFailure &&
    (GROUP_HTTP_ERRORS as readonly string[]).includes(error.code)
    ? (error.code as GroupHttpError)
    : "INTERNAL_ERROR";
}

/**
 * 一个市场的群 + 嵌入预览。`visible = false`（页签没选中 / 卡片不在屏上）时不发请求也不轮询；
 * 回到可见时立即拉一次。
 */
export function useMarketGroup(market: string, visible = true): MarketGroupEntry {
  const groups = useSocialRuntime().groups;
  const queryClient = useQueryClient();
  const enabled = groups !== null && market !== "" && visible;
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- 群聊客户端是装配根注入的 runtime 常量，不是数据维度；实例不进 key。
  const query = useQuery({
    queryKey: marketGroupKey(market),
    queryFn: () => {
      if (groups === null) throw new Error("group client missing");
      return groups.http.marketGroup(market);
    },
    enabled,
    retry: false,
    // 服务端边缘缓存 5 秒：这段时间内重复挂载不重复回源。
    staleTime: MARKET_GROUP_PREVIEW_CACHE_SECONDS * 1000,
    refetchInterval: enabled ? MARKET_GROUP_PREVIEW_POLL_MS : false,
  });
  const joining = useMutation({
    mutationFn: () => {
      if (groups === null) throw new Error("group client missing");
      return groups.http.joinMarketGroup(market);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: marketGroupKey(market) }),
  });
  return {
    status: query.data !== undefined ? "ready" : query.isError ? "error" : "loading",
    group: query.data ?? null,
    joining: joining.isPending,
    join: async () => {
      try {
        const { groupId } = await joining.mutateAsync();
        return { groupId };
      } catch (error) {
        return { error: errorCodeOf(error) };
      }
    },
    reload: () => void query.refetch(),
  };
}

/**
 * 已知的市场群状态（SIGLA-2319）：只读本市场预览在缓存里的结果，**不发请求**。web 市场区据此在 `none`
 * 时不画 Chat 页签（ADR-0284 §1）——可交易市场都有资格，`none` 只会在页签被选中拉过一次后才知道。
 * 还没拉过 = null。
 */
export function useKnownMarketGroupState(market: string): MarketGroupState | null {
  const query = useQuery<MarketGroupResponse>({
    queryKey: marketGroupKey(market),
    queryFn: skipToken,
  });
  return query.data?.state ?? null;
}
