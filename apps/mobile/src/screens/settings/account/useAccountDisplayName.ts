// 已保存账户的展示名：昵称优先，否则截断地址（账户 sheet 与重置钱包页共用）。
import { useLingui } from "@lingui/react/macro";

import type { SavedAccount } from "@sigla/account";

import { deriveWalletDisplayName } from "../../../platform/auth/loginIdentity";

export function useAccountDisplayName(): (account: SavedAccount) => string {
  const { i18n } = useLingui();
  return (account) =>
    deriveWalletDisplayName(i18n, { nickname: account.nickname }, account.address);
}
