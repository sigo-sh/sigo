import type BigNumber from "bignumber.js";

export interface PerpsMarginRiskSummary {
  readonly accountValue: BigNumber;
  readonly totalNotionalPosition: BigNumber;
}

export interface PerpsAccountRiskPosition {
  readonly coin: string;
  readonly marginMode: "cross" | "isolated";
  readonly marginUsed: BigNumber;
  readonly unrealizedPnl: BigNumber;
}

/**
 * 单个 Perp DEX 的归一化账户风险切片。
 *
 * 该读模型保留 HL 已发布的 summary 与完整 position 集合，不在 Perps 内做跨 DEX 聚合。
 */
export interface PerpsDexAccountRiskSlice {
  readonly dex: string;
  readonly marginSummary: PerpsMarginRiskSummary;
  readonly crossMarginSummary: PerpsMarginRiskSummary;
  readonly crossMaintenanceMargin: BigNumber;
  /** 该 DEX 自己的可提现额（`clearinghouseState.withdrawable`，逐仓加保证金上限 standard 账户分支用）。 */
  readonly withdrawable: BigNumber;
  readonly isolatedMargin: BigNumber;
  readonly positions: ReadonlyArray<PerpsAccountRiskPosition>;
}

/** Portfolio 可直接消费的 Published Language：风险切片附带该 DEX 抵押 token。 */
export interface PerpsDexAccountRisk extends PerpsDexAccountRiskSlice {
  readonly collateralToken: number | undefined;
}

/**
 * 主 perp DEX 的 dex 名：HL 约定空串（`clearinghouseState` 的 `dex`「Defaults to the empty string which
 * represents the first perp dex」，https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals）。
 */
export const MAIN_DEX = "";

/**
 * 「有持仓或占用保证金」：有仓，或该 DEX 账户权益 > 0。挂单保证金、逐仓划入的资金都计在
 * `marginSummary.accountValue` 里（风险切片不带 `totalMarginUsed`），权益为 0 的 DEX 上不可能有挂单占用。
 */
export function isActiveDex(
  slice: PerpsDexAccountRiskSlice,
  withPositions: ReadonlySet<string>,
): boolean {
  return withPositions.has(slice.dex) || slice.marginSummary.accountValue.gt(0);
}
