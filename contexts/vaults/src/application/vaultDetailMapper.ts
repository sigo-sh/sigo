import { isValidAddress, safeBN, type Address } from "@sigla/shared-kernel";

import { vaultDetailTvlUsd } from "../domain/calculators/vaultDetailTvlUsd";
import type {
  VaultDetail,
  VaultDiscoveryItem,
  VaultFollowerState,
  VaultHistoryPoint,
  VaultKind,
  VaultPortfolioRange,
  VaultPortfolioSnapshot,
  VaultRelationship,
} from "../domain/Vault";

export interface VaultDetailPortfolio {
  readonly accountValueHistory: ReadonlyArray<readonly [number, string]>;
  readonly pnlHistory: ReadonlyArray<readonly [number, string]>;
  readonly vlm: string;
}

export type RawVaultDetailPortfolio = ReadonlyArray<readonly [string, VaultDetailPortfolio]>;

export interface RawVaultFollowerState {
  readonly user: string;
  readonly vaultEquity: string;
  readonly pnl: string;
  readonly allTimePnl: string;
  readonly daysFollowing: number;
  readonly vaultEntryTime: number;
  readonly lockupUntil: number;
}

export interface RawVaultDetail {
  readonly name: string;
  readonly vaultAddress: string;
  readonly leader: string;
  readonly description: string;
  readonly portfolio: RawVaultDetailPortfolio;
  readonly apr: number;
  readonly followerState: RawVaultFollowerState | null;
  readonly leaderFraction: number;
  readonly leaderCommission: number;
  readonly followers: readonly RawVaultFollowerState[];
  readonly maxDistributable: number;
  readonly maxWithdrawable: number;
  readonly isClosed: boolean;
  readonly relationship: {
    readonly type: string;
    /** Parent Vault 才带：`{ childAddresses }`（https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#retrieve-details-for-a-vault）。 */
    readonly data?: { readonly childAddresses?: readonly string[] };
  };
  readonly allowDeposits: boolean;
  readonly alwaysCloseOnWithdraw: boolean;
}

const DETAIL_RANGES = new Set<string>(["day", "week", "month", "allTime"]);

function deriveSymbol(name: string): string {
  if (name.includes("HLP")) return "HLP";
  const letters = name.match(/[A-Za-z0-9]+/g) ?? [];
  const compact = letters
    .map((word) => word.charAt(0))
    .join("")
    .slice(0, 3)
    .toUpperCase();
  return compact || "V";
}

function relationshipKind(type: string): VaultKind {
  return type === "parent" ? "protocol" : "user";
}

function vaultRelationship(type: string): VaultRelationship {
  return type === "parent" || type === "child" ? type : "normal";
}

/** Component Vault 地址：只收合法地址（wire 不可信，坏条目跳过而不是整页失败）。 */
function componentVaultAddresses(relationship: RawVaultDetail["relationship"]): readonly Address[] {
  return (relationship.data?.childAddresses ?? []).filter(isValidAddress);
}

function ratioToPercent(value: number): string {
  return safeBN(String(value)).times(100).toFixed();
}

function mapHistory(
  points: ReadonlyArray<readonly [number, string]>,
): readonly VaultHistoryPoint[] {
  return points.map(([timestamp, value]) => ({ timestamp, value }));
}

function mapPortfolio(portfolio: RawVaultDetailPortfolio): readonly VaultPortfolioSnapshot[] {
  return portfolio.flatMap(([range, data]) => {
    if (!DETAIL_RANGES.has(range)) return [];
    return [
      {
        range: range as VaultPortfolioRange,
        accountValueHistory: mapHistory(data.accountValueHistory),
        pnlHistory: mapHistory(data.pnlHistory),
        volumeUsd: data.vlm,
      },
    ];
  });
}

function mapFollower(follower: RawVaultFollowerState): VaultFollowerState {
  return {
    user: follower.user,
    vaultEquityUsd: follower.vaultEquity,
    pnlUsd: follower.pnl,
    allTimePnlUsd: follower.allTimePnl,
    daysFollowing: follower.daysFollowing,
    vaultEntryTime: follower.vaultEntryTime,
    lockupUntil: follower.lockupUntil,
  };
}

export function mapVaultDetail(
  detail: RawVaultDetail,
  discovery?: VaultDiscoveryItem,
): VaultDetail {
  const portfolio = mapPortfolio(detail.portfolio);
  const relationship = vaultRelationship(detail.relationship.type);
  return {
    id: detail.vaultAddress,
    name: detail.name,
    symbol: discovery?.symbol ?? deriveSymbol(detail.name),
    kind: discovery?.kind ?? relationshipKind(detail.relationship.type),
    relationship,
    parentVaultAddress:
      relationship === "child" && isValidAddress(detail.leader) ? detail.leader : null,
    status: detail.isClosed ? "closed" : "open",
    leader: detail.leader,
    description: detail.description || discovery?.description || "",
    aprPct: ratioToPercent(detail.apr),
    tvlUsd: vaultDetailTvlUsd(portfolio),
    // followerState 是该 user 在这个 vault 的 HL 原始读（vaultDetails 带 user 查），比 discovery
    // 的 stats-data 汇总更权威；discovery 只在没有 followerState 时兜底（SIGLA-1299）。
    yourDepositUsd: detail.followerState?.vaultEquity ?? discovery?.yourDepositUsd ?? "0",
    ageDays: discovery?.ageDays ?? null,
    snapshot: discovery?.snapshot ?? {},
    portfolio,
    followerState: detail.followerState ? mapFollower(detail.followerState) : null,
    followers: detail.followers.map(mapFollower),
    leaderFractionPct: ratioToPercent(detail.leaderFraction),
    leaderCommissionPct: ratioToPercent(detail.leaderCommission),
    maxDistributableUsd: String(detail.maxDistributable),
    maxWithdrawableUsd: String(detail.maxWithdrawable),
    allowDeposits: detail.allowDeposits,
    alwaysCloseOnWithdraw: detail.alwaysCloseOnWithdraw,
    componentVaultAddresses: componentVaultAddresses(detail.relationship),
  };
}
