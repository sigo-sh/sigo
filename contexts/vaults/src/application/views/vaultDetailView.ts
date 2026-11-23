/**
 * Vault 详情页的展示投影：壳把 `useVaultDetail` 读回的 detail 传下来，拿可用档位、存取判据、
 * 已格式化的统计 / 业绩串与 hero 图投影；判据 / 投影 / 格式化公式留在 domain / application（ADR-0009）。
 */
import {
  projectVaultPerformance,
  projectVaultPersonalPerformance,
} from "../../domain/calculators/vaultPerformance";
import { canWithdrawFromVault, type VaultDetail } from "../../domain/Vault";
import { formatVaultIntegerUsd, formatVaultPastMonthReturn } from "../detail/vaultDetailFormatting";
import { vaultDepositorCountLabel } from "../vaultDepositors";
import {
  availableVaultDetailRanges,
  canDepositIntoVault,
  formatVaultCompactUsd,
  formatVaultSignedUsd,
  latestVaultPnl,
  projectVaultHeroChart,
  resolveVaultDetailRange,
  shortenVaultAddress,
  VAULT_DETAIL_RANGES,
  vaultValueTone,
  vaultWithdrawableEquityUsd,
  type VaultDetailRange,
  type VaultHeroChartInput,
  type VaultHeroChartView,
} from "../vaultDetail";
import {
  formatVaultApr,
  formatVaultUsd,
  getVaultAprTone,
  type VaultAprTone,
} from "../vaultDiscovery";

/** 已格式化的带号金额 + 着色。 */
export interface VaultSignedText {
  readonly text: string;
  readonly tone: VaultAprTone;
}

function signedUsd(value: string): VaultSignedText {
  return { text: formatVaultSignedUsd(value, 2), tone: vaultValueTone(value) };
}

export interface VaultDetailRangeSelection {
  /** 全部档位（官方同序）。 */
  readonly ranges: readonly VaultDetailRange[];
  /** 该 vault 实际有数据点的档位（空 history 的档不算可用）。 */
  readonly availableRanges: readonly VaultDetailRange[];
  /** 偏好在该 vault 上的实际渲染档：缺档落第一个可用档，不写回偏好（SIGLA-568）。 */
  readonly effectiveRange: VaultDetailRange;
}

/** 偏好档位 → 该 vault 的可用档位与实际渲染档。 */
export function vaultDetailRangeSelection(
  detail: VaultDetail,
  preferred: VaultDetailRange,
): VaultDetailRangeSelection {
  return {
    ranges: VAULT_DETAIL_RANGES,
    availableRanges: availableVaultDetailRanges(detail),
    effectiveRange: resolveVaultDetailRange(detail, preferred),
  };
}

export interface VaultDetailView {
  /** vault 未关闭且 leader 开着存入开关。 */
  readonly canDeposit: boolean;
  /** 原始账户权益 > 0（dust 舍位为零不等于从未存款）。 */
  readonly canWithdraw: boolean;
  readonly aprTone: VaultAprTone;
  readonly text: {
    /** TVL 整数档；无 TVL → null。 */
    readonly tvlInteger: string | null;
    /** TVL 紧凑档；无 TVL → null。 */
    readonly tvlCompact: string | null;
    readonly apr: string;
    /** 详情头卡 Past Month Return（0dp 百分数）。 */
    readonly pastMonthReturn: string;
    readonly leaderCommission: string;
    readonly leaderFraction: string;
    /** 短地址（`0x1234…abcd`）。 */
    readonly leader: string;
    readonly id: string;
    readonly parent: string | null;
    readonly depositorCount: string;
    readonly maxDistributable: string;
    readonly maxWithdrawable: string;
    readonly yourDeposit: string;
    /** 提款上限口径的 vault equity（不受 lockup 钳制）。 */
    readonly withdrawableEquity: string;
    /** 存款人 vault equity；未存入 → null。 */
    readonly followerEquity: string | null;
  };
  /** Component Vault 地址与短地址。 */
  readonly componentVaults: ReadonlyArray<{ readonly address: string; readonly text: string }>;
  /** 存款人未实现 / 全时 PnL（无存款人状态按 0）。 */
  readonly unrealizedPnl: VaultSignedText;
  readonly allTimePnl: VaultSignedText;
}

/** 详情页不随档位变化的判据与展示串。 */
export function vaultDetailViewOf(detail: VaultDetail): VaultDetailView {
  const follower = detail.followerState;
  return {
    canDeposit: canDepositIntoVault(detail),
    canWithdraw: canWithdrawFromVault(detail),
    aprTone: getVaultAprTone(detail.aprPct),
    text: {
      tvlInteger: detail.tvlUsd === null ? null : formatVaultIntegerUsd(detail.tvlUsd),
      tvlCompact: detail.tvlUsd === null ? null : formatVaultCompactUsd(detail.tvlUsd, 2),
      apr: formatVaultApr(detail.aprPct),
      pastMonthReturn: formatVaultPastMonthReturn(detail.aprPct),
      leaderCommission: formatVaultApr(detail.leaderCommissionPct),
      leaderFraction: formatVaultApr(detail.leaderFractionPct),
      leader: shortenVaultAddress(detail.leader),
      id: shortenVaultAddress(detail.id),
      parent:
        detail.parentVaultAddress === null ? null : shortenVaultAddress(detail.parentVaultAddress),
      depositorCount: vaultDepositorCountLabel(detail.followers.length),
      maxDistributable: formatVaultCompactUsd(detail.maxDistributableUsd, 2),
      maxWithdrawable: formatVaultCompactUsd(detail.maxWithdrawableUsd, 2),
      yourDeposit: formatVaultUsd(detail.yourDepositUsd, 2),
      withdrawableEquity: formatVaultUsd(vaultWithdrawableEquityUsd(detail), 2),
      followerEquity: follower ? formatVaultUsd(follower.vaultEquityUsd, 2) : null,
    },
    componentVaults: detail.componentVaultAddresses.map((address) => ({
      address,
      text: shortenVaultAddress(address),
    })),
    unrealizedPnl: signedUsd(follower?.pnlUsd ?? "0"),
    allTimePnl: signedUsd(follower?.allTimePnlUsd ?? "0"),
  };
}

export interface VaultRangePerformance {
  readonly vault: {
    /** 区间首末 pnl 之差；无该档快照 → null。 */
    readonly rangePnl: VaultSignedText | null;
    /** 区间末累计 pnl；无该档快照 → null（≠ "0"）。 */
    readonly latestPnl: VaultSignedText | null;
    readonly maxDrawdown: string | null;
    /** 区间成交额（紧凑档）；无该档快照 → null。 */
    readonly volume: string | null;
  };
  /** 存款人视角；未存入 → null。 */
  readonly personal: {
    readonly allTimePnl: VaultSignedText;
    readonly unrealizedPnl: VaultSignedText;
    readonly maxDrawdown: string | null;
  } | null;
}

/** 所选档位的 Vault Performance / Your Performance 展示串。 */
export function vaultRangePerformanceOf(
  detail: VaultDetail,
  range: VaultDetailRange,
): VaultRangePerformance {
  const performance = projectVaultPerformance(detail, range);
  const personal = projectVaultPersonalPerformance(detail, range);
  const latestPnl = latestVaultPnl(detail, range);
  return {
    vault: {
      rangePnl: performance.pnlUsd === null ? null : signedUsd(performance.pnlUsd),
      latestPnl: latestPnl === undefined ? null : signedUsd(latestPnl),
      maxDrawdown:
        performance.maxDrawdownPct === null ? null : formatVaultApr(performance.maxDrawdownPct),
      volume:
        performance.volumeUsd === null ? null : formatVaultCompactUsd(performance.volumeUsd, 2),
    },
    personal:
      personal === null
        ? null
        : {
            allTimePnl: signedUsd(personal.allTimePnlUsd),
            unrealizedPnl: signedUsd(personal.unrealizedPnlUsd),
            maxDrawdown:
              personal.maxDrawdownPct === null ? null : formatVaultApr(personal.maxDrawdownPct),
          },
  };
}

export interface VaultHeroChart extends VaultHeroChartView {
  /** 全部档位（官方同序）。 */
  readonly ranges: readonly VaultDetailRange[];
  readonly text: {
    /** 区间末累计 pnl（带号）；无值 → null。 */
    readonly pnl: string | null;
    /** 区间末账户价值（紧凑档）；无值 → null。 */
    readonly accountValue: string | null;
    /** 个人视角摘要；个人读模型未到 → null。 */
    readonly personalAllTimePnl: string | null;
    readonly personalUnrealizedPnl: string | null;
  };
}

/** 详情 hero 图（Vault / Your Performance × PnL / Value × range）投影 + 展示串，两壳共用。 */
export function vaultHeroChartOf(input: VaultHeroChartInput): VaultHeroChart {
  const chart = projectVaultHeroChart(input);
  const personal = input.personalPerformance;
  return {
    ...chart,
    ranges: VAULT_DETAIL_RANGES,
    text: {
      pnl: chart.pnlUsd === null ? null : formatVaultSignedUsd(chart.pnlUsd, 2),
      accountValue:
        chart.accountValueUsd === null ? null : formatVaultCompactUsd(chart.accountValueUsd, 2),
      personalAllTimePnl: personal ? formatVaultSignedUsd(personal.allTimePnlUsd, 2) : null,
      personalUnrealizedPnl: personal ? formatVaultSignedUsd(personal.unrealizedPnlUsd, 2) : null,
    },
  };
}
