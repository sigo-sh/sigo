/**
 * useTickSize — 一个 token（clobTokenId）的下单价 tick 读 hook（React Query 包 CLOB `/tick-size`）。
 *
 * 平台中立 headless。tick 是 per-market 事实且**会变**（变了还用旧值 = 拒单），故走 Query 缓存而非常量表；
 * 5 分钟 staleTime——比价格慢得多的量，但不是永不变。无鉴权、零身份。
 */
import { useQuery } from "@tanstack/react-query";
import type BigNumber from "bignumber.js";

import { fetchTickSize } from "../../../infrastructure/clob/fetchTickSize";

export function useTickSize(tokenId: string) {
  return useQuery<BigNumber>({
    queryKey: ["prediction", "tickSize", tokenId],
    queryFn: ({ signal }) => fetchTickSize({ tokenId, signal }),
    staleTime: 300_000,
  });
}
