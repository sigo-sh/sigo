import type { AccountSummary } from "./AccountSummary";

/**
 * 单个 Perp DEX 的持仓读模型（SIGLA-910）：该 DEX 的 clearinghouse 账户切片 + 持仓集合。
 *
 * 每个 HIP-3 DEX 有独立的保证金账户与抵押币，持仓的 uPnL / ROE / 保证金视图必须对着**所属 DEX**
 * 的账户切片算（`MarginService.viewForPosition`），不能借主 DEX 的 `useAccountSummary`。
 * 切片只含 perp 口径（不 join spot），unified 主 DEX 的 equity 因此回退 perp accountValue——
 * 持仓行只用 notional / uPnL / ROE，不受影响。
 */
export interface PerpsDexPositionsSlice {
  readonly dex: string;
  /** 该 DEX 的账户切片；`account.getOpenPositions()` 即该 DEX 的持仓。 */
  readonly account: AccountSummary;
}

/** Published Language：持仓切片附带该 DEX 抵押 token index（符号由壳 / portfolio join spot tokens）。 */
export interface PerpsDexPositions extends PerpsDexPositionsSlice {
  /** `undefined` = DEX 名单未到或查不到；展示侧不得臆造 USDC。 */
  readonly collateralToken: number | undefined;
}
