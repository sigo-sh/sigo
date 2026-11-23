// 交易员搜索的数据面（ADR-0251）：两个壳共用的 React Query owner。
// 输入是壳已经过意图解析、剥掉 `@` 的查询串；至少 2 个字符才发请求（server 同样拒绝短查询）。
// 300ms 防抖的是**入参**而非请求：query key 由稳定值组成，React Query 的缓存 / 去重跟着走。
import { useEffect, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { TRADER_SEARCH_MIN_QUERY_LENGTH } from "@sigla/unified-search";

import type { PublicUserApi } from "../../application/ports";
import type { TraderSearchRow } from "../../domain/user.types";
import { UserApiError } from "../../domain/userApiError";
import { publicUserQueryKeys } from "./publicUserQuery";

export interface TraderSearchSource {
  readonly apiOrigin: string | null;
  readonly api: { forOrigin(origin: string): PublicUserApi };
}

const SEARCH_DEBOUNCE_MS = 300;

export interface TraderSearch {
  readonly rows: readonly TraderSearchRow[];
  readonly isFetching: boolean;
  readonly isError: boolean;
  readonly error: Error | null;
}

export function useTraderSearch(
  source: TraderSearchSource,
  query: string,
  enabled = true,
): TraderSearch {
  const normalized = query.trim();
  const debounced = useDebounced(normalized, SEARCH_DEBOUNCE_MS);
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- API provider 是注入端口；环境与查询串才是缓存身份。
  const result = useQuery({
    queryKey: publicUserQueryKeys.traders(source.apiOrigin, debounced),
    queryFn: () => {
      if (!source.apiOrigin) throw new UserApiError("unavailable");
      return source.api.forOrigin(source.apiOrigin).searchTraders(debounced);
    },
    enabled: enabled && debounced.length >= TRADER_SEARCH_MIN_QUERY_LENGTH,
    retry: false,
    networkMode: "always",
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  });
  return {
    rows: result.data ?? [],
    isFetching: result.isFetching,
    isError: result.isError,
    error: result.error,
  };
}

/** 把一个高频变化的值延后到「停下来之后」；输出是输入加时间的函数，不归 state 派生。 */
function useDebounced(value: string, delayMs: number): string {
  const [settled, setSettled] = useState(value);

  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);

  return settled;
}
