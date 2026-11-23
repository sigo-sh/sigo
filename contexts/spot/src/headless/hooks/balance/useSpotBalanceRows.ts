/**
 * 余额表读模型（ADR-0323 §5）：估值 / 排序在内核算好，壳只格式化。分享卡投影是纯函数（`spotShareSnapshotsOf`，经 `/shell`）。
 */
import type { Address, MarketDataDemand } from "@sigla/shared-kernel";

import {
  projectSpotBalanceRows,
  type SpotBalanceRow,
} from "../../../application/balance/spotBalanceRows";
import { useSpotValuationPx } from "../market-data/useSpotUsdcValuation";
import { useSpotBalanceList } from "./useSpotBalanceList";

/** 用户现货余额行：零余额剔除 + USDC 估值（markPx 口径）+ 估值降序。 */
export function useSpotBalanceRows(
  address: Address | undefined,
  demand: MarketDataDemand,
): ReadonlyArray<SpotBalanceRow> {
  const { balances } = useSpotBalanceList(address, demand);
  const markPxFor = useSpotValuationPx(demand);
  return projectSpotBalanceRows({ balances, markPxFor });
}
