// 已保存账户（ADR-0173）—— 账户外壳（切换 sheet / 账户详情）读本地展示元数据
// （进入方式、钱包名、昵称、时间戳）的单一出口。身份 / 地址仍以 read-identity 为准，这里只补元数据。
import { useSyncExternalStore } from "react";

import type { SavedAccount, SavedAccounts } from "@sigla/account";
import { activeSavedAccount } from "@sigla/account/shell";

import { activeAccountStore } from "./activeAccountStore";

/** 本机全部已保存账户 + 活跃指针（切换 sheet 的列表）。 */
export function useSavedAccounts(): SavedAccounts {
  return useSyncExternalStore(activeAccountStore.subscribe, activeAccountStore.accounts);
}

export function useActiveSavedAccount(): SavedAccount | undefined {
  return activeSavedAccount(useSavedAccounts());
}
