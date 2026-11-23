import { useQuery } from "@tanstack/react-query";

import { demandQueryGates, type MarketDataDemand } from "@sigla/shared-kernel";

import { useSpotRuntime } from "../../providers/spotRuntimeSlot";

const NO_TOKENS: ReadonlySet<number> = new Set();

/** 按 reserve 快照身份缓存 token 集合：快照不变即同一 Set，下游行投影的记忆化才命得中。 */
const tokenSets = new WeakMap<object, ReadonlySet<number>>();

/**
 * borrow/lend reserve 的 token index 集合（官方 `borrowLendTokens`）——Balances PNL 留空规则 (c) 的输入。
 * 与 `useSpotEarnSummary` 共用同一条 reserve 查询缓存；`enabled=false`（非 PM 账户）不发请求。
 * 未到 / 读失败按空集：不额外留空（见 `SpotPnlBlankContext`）。
 */
export function useSpotBorrowLendTokens(
  demand: MarketDataDemand,
  enabled: boolean,
): ReadonlySet<number> {
  const runtime = useSpotRuntime();
  const reservesQuery = useQuery({
    queryKey: ["spot", "lending-supply-metadata", runtime.account],
    queryFn: () => runtime.account.getLendingSupplyMetadata(),
    staleTime: 60_000,
    ...demandQueryGates(demand, enabled),
  });
  const reserves = reservesQuery.data;
  if (!enabled || reserves === undefined) return NO_TOKENS;
  const cached = tokenSets.get(reserves);
  if (cached !== undefined) return cached;
  const tokens = new Set(reserves.map((reserve) => reserve.token));
  tokenSets.set(reserves, tokens);
  return tokens;
}
