/**
 * Vault Account State —— 某个 vault 交易账户的只读视图（见 CONTEXT.md 同名词条）。
 *
 * 输入是「被观察地址集合」里每个地址的 HL 账户快照（Parent Vault = 自身 + 全部 Component Vault；
 * 普通 vault = 只有自身）；输出是余额行 + 按币种合并的持仓行。口径判官：
 * docs/spikes/hl-parent-vault-account-state/FINDINGS.md（官方前端的未文档化聚合，SIGLA-990 实测）。
 */
import type BigNumber from "bignumber.js";

import type { Address } from "@sigla/shared-kernel";

export type VaultMarginMode = "cross" | "isolated";

/** 累计资金费三窗口（HL `cumFunding` 口径：正值 = 已付、负值 = 已收）。 */
export interface VaultCumFunding<T> {
  readonly allTime: T;
  readonly sinceOpen: T;
  readonly sinceChange: T;
}

/** 单个地址上某币种的一条持仓腿（HL `clearinghouseState.assetPositions[*].position`）。 */
export interface VaultPerpLeg {
  readonly coin: string;
  /** 带符号数量 `szi`（+多 / −空）。 */
  readonly signedSize: string;
  readonly entryPrice: string;
  /** `|szi| × mark`（快照时刻的 mark）。 */
  readonly positionValue: string;
  readonly leverage: number;
  readonly marginMode: VaultMarginMode;
  /** HL `liquidationPx`；null = 该腿没有强平价。 */
  readonly liquidationPrice: string | null;
  readonly marginUsed: string;
  readonly cumFunding: VaultCumFunding<string>;
}

/** 单个地址的 perp 账户快照。 */
export interface VaultPerpAccountSnapshot {
  /** HL `marginSummary.accountValue`。 */
  readonly accountValue: string;
  readonly positions: readonly VaultPerpLeg[];
}

/** 单个地址的一条 spot 余额（HL `spotClearinghouseState.balances[*]`）。 */
export interface VaultSpotBalanceSnapshot {
  readonly coin: string;
  readonly token: number;
  readonly total: string;
  readonly hold: string;
  readonly entryNtl: string;
}

/** 被观察地址集合中一个地址的快照；某一侧尚未到达时为 undefined。 */
export interface VaultAddressSnapshot {
  readonly address: Address;
  readonly perp: VaultPerpAccountSnapshot | undefined;
  readonly spot: readonly VaultSpotBalanceSnapshot[] | undefined;
}

/**
 * 按币种合并后的一行持仓。
 *
 * - 普通 vault（只观察自身）：各字段即 HL 权威快照原样。
 * - Parent Vault（自身 + Component Vault）：官方前端合并口径（FINDINGS「Positions」）——
 *   Entry 按 `|szi|` 加权、Margin = `|Σszi| × mark / leverage`、Funding 逐窗口求和；
 *   强平价恒 null（跨 component 的净仓位没有单一强平价，SIGLA-983 编排决策 2）。
 *   Margin 取快照 mark（约 5s 一帧随 WS 刷新），不随每个 mark tick 变。
 *
 * Position Value / PNL / ROE 依赖实时 mark，不在快照里：由壳按 `signedSize × (mark − entryPrice)`
 * 与 `|signedSize| × entryPrice / leverage` 用实时 mark 重算（与官方同式）。
 */
export interface VaultPositionRow {
  readonly coin: string;
  /** 净额 `Σszi`，恒非零（净额为零的币种不出行）。 */
  readonly signedSize: BigNumber;
  readonly entryPrice: BigNumber;
  readonly leverage: number;
  readonly marginMode: VaultMarginMode;
  readonly liquidationPrice: BigNumber | null;
  readonly margin: BigNumber;
  /**
   * 快照时刻的仓位价值 `|Σszi| × mark`（mark 同 Margin 取主腿快照）。只作排序键用（`positions` 按它降序，
   * 同官方缺省 Position Value 降序）：展示的 Position Value 仍由壳按实时 mark 重算。
   */
  readonly snapshotPositionValue: BigNumber;
  readonly cumFunding: VaultCumFunding<BigNumber>;
  /** 参与合并的腿数。 */
  readonly legCount: number;
}

/** perp 侧 USDC（官方 `USDC (Perps)` 行）。 */
export interface VaultPerpBalance {
  /** `Σ marginSummary.accountValue`。 */
  readonly total: BigNumber;
  /** `Σ 持仓行 margin`。 */
  readonly marginUsed: BigNumber;
  /** `total − marginUsed`（官方口径，不是 `Σwithdrawable`）。 */
  readonly available: BigNumber;
}

/** 按 token 合并后的一条 spot 余额。 */
export interface VaultSpotBalanceRow {
  readonly coin: string;
  readonly token: number;
  readonly total: BigNumber;
  readonly hold: BigNumber;
  readonly entryNtl: BigNumber;
}

export interface VaultAccountState {
  /** 被观察地址集合（首个恒为 vault 自身）。 */
  readonly addresses: readonly Address[];
  /** 按快照仓位价值降序。 */
  readonly positions: readonly VaultPositionRow[];
  /** perp 账户价值为零时为 null（不出 `USDC (Perps)` 行）。 */
  readonly perpBalance: VaultPerpBalance | null;
  readonly spotBalances: readonly VaultSpotBalanceRow[];
}
