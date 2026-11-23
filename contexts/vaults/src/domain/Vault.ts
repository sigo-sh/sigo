/**
 * Vaults domain 种子 —— USDC 资本委托给交易策略。见 contexts/vaults/CONTEXT.md。
 * vaultAddress 是**目标金库地址**(用户选存进哪个 vault)，必传业务参数，
 * 与 D1 单账户不变量里「禁传签名身份 vaultAddress」不同概念。
 */
import { safeBN, type Address } from "@sigla/shared-kernel";

export interface Vault {
  readonly address: Address;
  readonly name: string;
  /** 年化（HL vault APR 字符串）。 */
  readonly apr: string;
  /** 金库总锁仓（USDC）。 */
  readonly tvl: string;
}

/** vaultTransfer action 意图（存入/赎回）。经 Account TradingSigner 签名。 */
export interface VaultTransferIntent {
  readonly vaultAddress: Address;
  readonly isDeposit: boolean;
  readonly usd: string;
}

export interface VaultDepositorEquity {
  readonly vaultAddress: Address;
  readonly equityUsd: string;
  readonly lockedUntilTimestamp: number;
}

export type VaultKind = "protocol" | "user";

export type VaultRelationship = "normal" | "parent" | "child";

/**
 * 存入后的锁定期（天）。官方：「HLP has a lock-up period of 4 days. User vaults have a lock-up
 * period of 1 day.」——https://hyperliquid.gitbook.io/hyperliquid-docs/hypercore/vaults/for-vault-depositors-legacy
 * `protocol` 在本模型里 = parent 关系的 vault；可存入的 protocol vault 只有 HLP（其 child vault 不收存款），
 * 故 protocol ⇒ 4 天。将来出现第二个可存入的 protocol vault 时要回到官方文档重核。
 */
export function vaultDepositLockupDays(kind: VaultKind): number {
  return kind === "protocol" ? 4 : 1;
}

export type VaultStatus = "open" | "closed";

export function isTopLevelVaultRelationship(relationshipType: string): boolean {
  return relationshipType !== "child";
}

export const VAULT_PORTFOLIO_RANGES = ["day", "week", "month", "allTime"] as const;

export type VaultPortfolioRange = (typeof VAULT_PORTFOLIO_RANGES)[number];

/** stats-data `pnls` 按 range 键控，不切片冒充；缺档省略该键（取值方按 `snapshot[range] ?? []` 读）。 */
export type VaultSnapshotByRange = Readonly<
  Partial<Record<VaultPortfolioRange, readonly string[]>>
>;

export interface VaultDiscoveryItem {
  readonly id: string;
  readonly name: string;
  readonly symbol: string;
  readonly kind: VaultKind;
  readonly status: VaultStatus;
  readonly leader: string;
  readonly aprPct: string;
  readonly tvlUsd: string;
  readonly yourDepositUsd: string;
  readonly ageDays: number;
  readonly description: string;
  readonly snapshot: VaultSnapshotByRange;
}

export interface VaultHistoryPoint {
  readonly timestamp: number;
  readonly value: string;
}

export interface VaultPortfolioSnapshot {
  readonly range: VaultPortfolioRange;
  readonly accountValueHistory: readonly VaultHistoryPoint[];
  readonly pnlHistory: readonly VaultHistoryPoint[];
  readonly volumeUsd: string;
}

export interface VaultPersonalPerformance {
  readonly portfolio: readonly VaultPortfolioSnapshot[];
  readonly allTimePnlUsd: string;
  readonly unrealizedPnlUsd: string;
}

export interface VaultFollowerState {
  readonly user: string;
  readonly vaultEquityUsd: string;
  readonly pnlUsd: string;
  readonly allTimePnlUsd: string;
  readonly daysFollowing: number;
  readonly vaultEntryTime: number;
  readonly lockupUntil: number;
}

export interface VaultDetail {
  readonly id: string;
  readonly name: string;
  readonly symbol: string;
  readonly kind: VaultKind;
  readonly relationship: VaultRelationship;
  /** child 的 leader 是 parent 地址；无效地址保持 null，不改变 kind 的锁期语义。 */
  readonly parentVaultAddress: Address | null;
  readonly status: VaultStatus;
  readonly leader: string;
  readonly description: string;
  readonly aprPct: string;
  /** vaultDetails allTime account value 末点；空、负值或非有限值为 null，不是零。 */
  readonly tvlUsd: string | null;
  readonly yourDepositUsd: string;
  /** stats-data 年龄；null = 无数据（未到 / 失败 / 未收录）。 */
  readonly ageDays: number | null;
  readonly snapshot: VaultSnapshotByRange;
  readonly portfolio: readonly VaultPortfolioSnapshot[];
  readonly followerState: VaultFollowerState | null;
  readonly followers: readonly VaultFollowerState[];
  readonly leaderFractionPct: string;
  readonly leaderCommissionPct: string;
  readonly maxDistributableUsd: string;
  readonly maxWithdrawableUsd: string;
  readonly allowDeposits: boolean;
  readonly alwaysCloseOnWithdraw: boolean;
  /**
   * 该 vault 的全部 Component Vault 地址（HL `relationship.data.childAddresses`）；普通 vault 为空。
   * 非空即 Parent Vault：其 Vault Account State 合并自身 + 这些地址。
   */
  readonly componentVaultAddresses: readonly Address[];
}

/** 提款入口看原始账户权益，dust 舍位为零不等于从未存款。 */
export function canWithdrawFromVault(
  detail: Pick<VaultDetail, "followerState" | "yourDepositUsd">,
): boolean {
  return safeBN(detail.followerState?.vaultEquityUsd ?? detail.yourDepositUsd).gt(0);
}

/**
 * Withdraw 是否仍在存入锁定期内（`followerState.lockupUntil > now`）。官方前端同判据
 * （testnet bundle `VaultWithdrawModal-*.js`：`now() > followerState.lockupUntil` 才放行提交）。
 * 未存款（无 `followerState`）不算锁定——本来 MAX 为 0 也提交不了。
 */
export function isVaultWithdrawLocked(
  detail: Pick<VaultDetail, "followerState">,
  nowMs: number,
): boolean {
  return detail.followerState !== null && detail.followerState.lockupUntil > nowMs;
}
