// 签名栈装配用的「当前账户」：master 地址 + 账户来源（`MasterSignerProvider` 的入参，ADR-0177）。
//
// 🔒 只吃 live 身份（ADR-0141 决策 4），且只认与身份同址的活跃已保存账户（mobile 的账户只经账户切换命令入列，
// 身份就是列表里那一条）。纯函数，可脱框架单测。
import type { MasterSignerRequest, SavedAccounts } from "@sigla/account";
import { activeSavedAccount } from "@sigla/account/shell";

import type { ReadIdentity } from "./readIdentityContext";

export function signingAccount(
  identity: ReadIdentity,
  accounts: SavedAccounts,
): MasterSignerRequest | null {
  if (identity.status !== "authenticated" || identity.provenance !== "live") return null;
  const address = identity.address;
  if (address === undefined) return null;
  const saved = activeSavedAccount(accounts);
  return saved !== undefined && saved.address.toLowerCase() === address.toLowerCase()
    ? saved
    : null;
}
