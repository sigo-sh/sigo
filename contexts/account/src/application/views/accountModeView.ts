import {
  accountTypeFromAbstraction,
  isUnifiedBalanceMode,
  type AccountAbstractionMode,
  type AccountType,
} from "../../domain/accountAbstraction";

/**
 * 账户模式投影（两壳共用，经 `/shell`；ADR-0009：判据归 `domain/accountAbstraction`，壳只读结果）。
 * 入参是 `useAccountMode` 读回的 HL `userAbstraction`；模式未到传 `undefined`。
 */

/** 账户类型（Unified / Portfolio Margin / Manual）；模式未到 = undefined。 */
export function accountTypeOf(mode: AccountAbstractionMode): AccountType;
export function accountTypeOf(mode: AccountAbstractionMode | undefined): AccountType | undefined;
export function accountTypeOf(mode: AccountAbstractionMode | undefined): AccountType | undefined {
  return mode === undefined ? undefined : accountTypeFromAbstraction(mode);
}

/** 统一余额口径（Unified 与 Portfolio Margin）；模式未到 = false。 */
export function usesUnifiedBalance(mode: AccountAbstractionMode | undefined): boolean {
  return mode !== undefined && isUnifiedBalanceMode(mode);
}
