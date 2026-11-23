import type { LocalWallet } from "@sigla/wallet";

import { derivedAccountName } from "../../domain/saved-accounts/accountNaming";
import { canExportKey } from "../../domain/saved-accounts/accountSource";
import { receiveAccess, type ReceiveAccess } from "../../domain/saved-accounts/receiveAccess";
import {
  activeSavedAccount,
  canHideSavedAccount,
  SAVED_ACCOUNT_LIMIT,
  SAVED_ACCOUNT_NICKNAME_MAX_LENGTH,
  type SavedAccount,
  type SavedAccounts,
} from "../../domain/saved-accounts/savedAccount";

/**
 * 已保存账户投影（ADR-0173 决策 1/2，两壳共用，经 `/shell`）：列表规则、上限与能力谓词在 domain，壳只读已算好的值。
 */

/** 本机已保存账户的领域上限（账户数 / 昵称长度）。 */
export interface SavedAccountRules {
  readonly limit: number;
  readonly nicknameMaxLength: number;
}

export const SAVED_ACCOUNT_RULES: SavedAccountRules = {
  limit: SAVED_ACCOUNT_LIMIT,
  nicknameMaxLength: SAVED_ACCOUNT_NICKNAME_MAX_LENGTH,
};

/** 单个账户的能力（按来源谓词）；账户未到 = 全假。 */
export interface SavedAccountCapabilities {
  readonly canHide: boolean;
  readonly canExportKey: boolean;
}

const NO_ACCOUNT: SavedAccountCapabilities = { canHide: false, canExportKey: false };

export function savedAccountCapabilitiesOf(
  account: Pick<SavedAccount, "source"> | undefined,
): SavedAccountCapabilities {
  if (account === undefined) return NO_ACCOUNT;
  return { canHide: canHideSavedAccount(account), canExportKey: canExportKey(account.source) };
}

/** 派生账户默认名「Account {index+1}」（ADR-0181）；还没有派生序号 = undefined。 */
export function derivedAccountNameOf(index: number | undefined): string | undefined {
  return index === undefined ? undefined : derivedAccountName(index);
}

/** 活跃账户此刻的资金入口硬门（SIGLA-1483）；没有活跃账户 = null。 */
export function activeReceiveAccessOf(
  savedAccounts: SavedAccounts,
  localWallets: readonly LocalWallet[] | undefined,
): ReceiveAccess | null {
  const account = activeSavedAccount(savedAccounts);
  if (account === undefined) return null;
  return receiveAccess({ account, savedAccounts: savedAccounts.accounts, localWallets });
}
