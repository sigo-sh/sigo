/**
 * 交易员页的榜单名次读模型：自己订阅榜单（`useLeaderboard`），按 30D PNL 降序给出该地址的全局 Rank 行。
 * 名次公式留在 application（`findLeaderboardTraderRank`，ADR-0009）。
 */
import {
  findLeaderboardTraderRank,
  type RankedLeaderboardRow,
} from "../../application/projectLeaderboardOrdering";
import { useLeaderboard } from "./useLeaderboard";

/** 榜单未到或该地址不在榜 → undefined。 */
export function useLeaderboardTraderRank(address: string): RankedLeaderboardRow | undefined {
  const { data } = useLeaderboard();
  return data === undefined ? undefined : findLeaderboardTraderRank(data, address);
}
