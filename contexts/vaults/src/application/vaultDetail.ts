import { safeBN, withThousands } from "@sigla/shared-kernel";

import {
  VAULT_PORTFOLIO_RANGES,
  type VaultDepositorEquity,
  type VaultDetail,
  type VaultDiscoveryItem,
  type VaultHistoryPoint,
  type VaultPersonalPerformance,
  type VaultPortfolioRange,
  type VaultPortfolioSnapshot,
} from "../domain/Vault";
import { formatVaultUsd, getVaultAprTone, type VaultAprTone } from "./vaultDiscovery";

export const VAULT_DETAIL_RANGES = VAULT_PORTFOLIO_RANGES;

export type VaultDetailRange = (typeof VAULT_DETAIL_RANGES)[number];

export function findVaultDiscoveryItem(
  vaults: readonly VaultDiscoveryItem[],
  id: string,
): VaultDiscoveryItem | undefined {
  const normalized = id.toLowerCase();
  return vaults.find((vault) => vault.id.toLowerCase() === normalized);
}

export function shortenVaultAddress(address: string): string {
  if (address.length <= 13) return address;
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

/** 紧凑档 USD（`$1.2B` / `$3.4M` / `$56.7K`）；位数必填，理由同 {@link formatVaultUsd}。 */
export function formatVaultCompactUsd(value: string, decimals: number): string {
  const amount = safeBN(value);
  const abs = amount.abs();
  if (abs.gte(1_000_000_000))
    return `$${withThousands(amount.div(1_000_000_000).toFixed(decimals))}B`;
  if (abs.gte(1_000_000)) return `$${withThousands(amount.div(1_000_000).toFixed(decimals))}M`;
  if (abs.gte(1_000)) return `$${withThousands(amount.div(1_000).toFixed(decimals))}K`;
  return formatVaultUsd(value, decimals);
}

/** 带号 USD；位数必填，理由同 {@link formatVaultUsd}。 */
export function formatVaultSignedUsd(value: string, decimals: number): string {
  const amount = safeBN(value);
  const roundedAmount = amount.decimalPlaces(decimals);
  const prefix = roundedAmount.gt(0) ? "+" : "";
  return `${prefix}${formatVaultUsd(value, decimals)}`;
}

export function vaultValueTone(value: string): VaultAprTone {
  return getVaultAprTone(value);
}

/** 能否存入：vault 未关闭且 leader 开着存入开关。提款不受此限。 */
export function canDepositIntoVault(
  detail: Pick<VaultDetail, "status" | "allowDeposits">,
): boolean {
  return detail.status === "open" && detail.allowDeposits;
}

/** 当前账户在该 vault 的存款权益行（vault equities 里有本 vault 即有持仓，同 web Your Position 判据）。 */
export function findVaultDepositorEquity(
  equities: readonly VaultDepositorEquity[] | undefined,
  vaultId: string,
): VaultDepositorEquity | undefined {
  const normalized = vaultId.toLowerCase();
  return equities?.find((equity) => equity.vaultAddress.toLowerCase() === normalized);
}

/** 当前存款人的权威 vault equity；用于提款上限，不受展示的 lockup 时间钳制。 */
export function vaultWithdrawableEquityUsd(detail: VaultDetail): string {
  return detail.followerState?.vaultEquityUsd ?? detail.yourDepositUsd;
}

/** 只认所选 range 的快照——缺档返回 undefined，绝不拿别的 range 顶包（SIGLA-568）。 */
function findVaultPortfolio(
  detail: VaultDetail,
  range: VaultPortfolioRange,
): VaultPortfolioSnapshot | undefined {
  return detail.portfolio.find((item) => item.range === range);
}

/** 快照存在 ≠ 有数据：HL 对全新 vault 会把该档的两条 history 返成空数组。 */
function hasSnapshotPoints(snapshot: VaultPortfolioSnapshot | undefined): boolean {
  return (
    snapshot !== undefined &&
    (snapshot.accountValueHistory.length > 0 || snapshot.pnlHistory.length > 0)
  );
}

/** 该 detail 实际持有数据点的档位，按 VAULT_DETAIL_RANGES 顺序（空 history 的档不算可用）。 */
export function availableVaultDetailRanges(detail: VaultDetail): readonly VaultDetailRange[] {
  return VAULT_DETAIL_RANGES.filter((range) =>
    hasSnapshotPoints(detail.portfolio.find((item) => item.range === range)),
  );
}

/**
 * 偏好档位在该 vault 上的实际渲染档：偏好可能指向该 vault 没有数据的档 → 落到第一个可用档，
 * 全都没有时保持偏好（壳层走空态）。不写回偏好，换个 vault 仍按偏好走（SIGLA-568）。
 */
export function resolveVaultDetailRange(
  detail: VaultDetail,
  preferred: VaultDetailRange,
): VaultDetailRange {
  const available = availableVaultDetailRanges(detail);
  return available.includes(preferred) ? preferred : (available[0] ?? preferred);
}

/** 区间末累计 pnl；无该档快照 → undefined（≠ "0"，壳层须走无值口径）。 */
export function latestVaultPnl(
  detail: VaultDetail,
  range: VaultPortfolioRange,
): string | undefined {
  return findVaultPortfolio(detail, range)?.pnlHistory.at(-1)?.value;
}

/** 区间成交额；无该档快照 → undefined（≠ "0"，壳层须走无值口径）。 */
export function latestVaultVolume(
  detail: VaultDetail,
  range: VaultPortfolioRange,
): string | undefined {
  return findVaultPortfolio(detail, range)?.volumeUsd;
}

export type VaultPerformanceMetric = "pnl" | "value";

export type VaultChartScope = "vault" | "personal";

export interface VaultHeroChartInput {
  readonly detail: VaultDetail;
  /** 个人视角的读模型；未存入 / 未读回 → null（个人视角走无值口径）。 */
  readonly personalPerformance: VaultPersonalPerformance | null | undefined;
  readonly scope: VaultChartScope;
  readonly metric: VaultPerformanceMetric;
  /** 已经过 `resolveVaultDetailRange` 落档的渲染档。 */
  readonly range: VaultPortfolioRange;
}

export interface VaultHeroChartView {
  /** 区间末累计 pnl；无该档快照 → null（≠ "0"，壳层走 N/A）。 */
  readonly pnlUsd: string | null;
  /** 区间末账户价值；无该档快照 → null。 */
  readonly accountValueUsd: string | null;
  /** 所选 metric 有没有值——空态按 metric 判：PnL 有序列而账户价值为空时 PnL 图仍要画。 */
  readonly hasPerformance: boolean;
  /** 所选 metric 的折线点（原始金额字符串，壳只在像素几何边界换 number）。 */
  readonly points: readonly VaultHistoryPoint[];
  /** headline 着色：无值或 Value 档恒中性，PnL 档按 pnl 符号。 */
  readonly headlineTone: VaultAprTone;
  /** pnl 本身的着色（Value 档下的 pnl 副行用）。 */
  readonly pnlTone: VaultAprTone;
  /** 曲线语义恒按区间 pnl 符号，无 pnl 时中性；不由 APR 或指标切换决定。 */
  readonly chartTone: VaultAprTone;
}

/**
 * 详情 hero 图投影（Vault Performance / Your Performance × PnL / Value × range），两壳共用。
 * 只认所选 range 的快照——缺档不拿别的 range 顶包（SIGLA-568）；个人视角只读个人 portfolio。
 */
export function projectVaultHeroChart({
  detail,
  personalPerformance,
  scope,
  metric,
  range,
}: VaultHeroChartInput): VaultHeroChartView {
  const snapshot =
    scope === "personal"
      ? personalPerformance?.portfolio.find((item) => item.range === range)
      : findVaultPortfolio(detail, range);
  const pnlUsd = snapshot?.pnlHistory.at(-1)?.value ?? null;
  const accountValueUsd = snapshot?.accountValueHistory.at(-1)?.value ?? null;
  const hasPerformance = metric === "pnl" ? pnlUsd !== null : accountValueUsd !== null;
  const pnlTone = pnlUsd === null ? "neutral" : getVaultAprTone(pnlUsd);
  return {
    pnlUsd,
    accountValueUsd,
    hasPerformance,
    points: (metric === "pnl" ? snapshot?.pnlHistory : snapshot?.accountValueHistory) ?? [],
    headlineTone: !hasPerformance || metric === "value" ? "neutral" : pnlTone,
    pnlTone,
    chartTone: pnlTone,
  };
}
