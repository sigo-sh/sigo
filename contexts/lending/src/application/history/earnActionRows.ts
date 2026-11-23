import type BigNumber from "bignumber.js";

import type { AccountAbstractionMode } from "@sigla/account";
import { isUnifiedBalanceMode } from "@sigla/account/server";

import { calculateEarnActionValueChange } from "../../domain/calculators/earnActionValueChange";
import type { EarnAction, EarnActionOperation } from "../../domain/EarnAction";
import type { LendingTokenMetadata } from "../earnTables";

/** 资金位置：Unified / Portfolio Margin 账户的现货侧即 Trading Account，其余为 Spot（官方 bundle）。 */
export type EarnActionLocation = "tradingAccount" | "spot" | "earn";

export interface EarnActionRow {
  readonly id: string;
  readonly time: number;
  readonly hash: string;
  readonly operation: EarnActionOperation;
  readonly source: EarnActionLocation;
  readonly destination: EarnActionLocation;
  /** 带符号的 token 数量；`interestAmount` 不计入。 */
  readonly accountValueChange: BigNumber;
  /** HL L1 token 名（CSV 导出等原始口径）。 */
  readonly token: string;
  /** token 显示名（Spot Token Display Name）；渲染用它，Spot 元数据缺该 token 时退回 L1 名。 */
  readonly asset: string;
}

/** Earn Action History 行投影：新→旧，账户模式决定现货侧叫 Trading Account 还是 Spot。 */
export function projectEarnActionRows(
  actions: ReadonlyArray<EarnAction>,
  accountMode: AccountAbstractionMode,
  tokens: ReadonlyArray<Pick<LendingTokenMetadata, "name" | "displayName">>,
): ReadonlyArray<EarnActionRow> {
  const displayNameByName = new Map(tokens.map((token) => [token.name, token.displayName]));
  const account: EarnActionLocation = isUnifiedBalanceMode(accountMode) ? "tradingAccount" : "spot";
  return [...actions]
    .sort((a, b) => b.time - a.time)
    .map((action) => ({
      id: action.id,
      time: action.time,
      hash: action.hash,
      operation: action.operation,
      source: action.isIntoEarn ? account : "earn",
      destination: action.isIntoEarn ? "earn" : account,
      accountValueChange: calculateEarnActionValueChange(action),
      token: action.token,
      asset: displayNameByName.get(action.token) ?? action.token,
    }));
}
