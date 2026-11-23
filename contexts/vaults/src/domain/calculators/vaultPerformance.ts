import { calculateMaxDrawdownPct, safeBN } from "@sigla/shared-kernel";

import type { VaultDetail, VaultPortfolioRange, VaultPortfolioSnapshot } from "../Vault";

export interface VaultPerformanceView {
  readonly pnlUsd: string | null;
  readonly maxDrawdownPct: string | null;
  readonly volumeUsd: string | null;
}

export interface VaultPersonalPerformanceView {
  readonly allTimePnlUsd: string;
  readonly unrealizedPnlUsd: string;
  readonly maxDrawdownPct: string | null;
}

function maxDrawdownPct(snapshot: VaultPortfolioSnapshot | undefined, startTime?: number) {
  if (!snapshot?.pnlHistory.length || !snapshot.accountValueHistory.length) return null;
  return calculateMaxDrawdownPct(snapshot.accountValueHistory, snapshot.pnlHistory, startTime);
}

export function projectVaultPerformance(
  detail: Pick<VaultDetail, "portfolio">,
  range: VaultPortfolioRange,
): VaultPerformanceView {
  const snapshot = detail.portfolio.find((entry) => entry.range === range);
  const firstPnl = snapshot?.pnlHistory[0];
  const lastPnl = snapshot?.pnlHistory.at(-1);
  return {
    pnlUsd: firstPnl && lastPnl ? safeBN(lastPnl.value).minus(firstPnl.value).toString() : null,
    maxDrawdownPct: maxDrawdownPct(snapshot),
    volumeUsd: snapshot?.volumeUsd ?? null,
  };
}

export function projectVaultPersonalPerformance(
  detail: Pick<VaultDetail, "portfolio" | "followerState">,
  range: VaultPortfolioRange,
): VaultPersonalPerformanceView | null {
  const follower = detail.followerState;
  if (!follower) return null;
  const snapshot = detail.portfolio.find((entry) => entry.range === range);
  return {
    allTimePnlUsd: follower.allTimePnlUsd,
    unrealizedPnlUsd: follower.pnlUsd,
    // 当前官方 gce 取 vault 区间并从入场时间开始，按原下标读取账户价值。
    maxDrawdownPct: maxDrawdownPct(snapshot, follower.vaultEntryTime),
  };
}
