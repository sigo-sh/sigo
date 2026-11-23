/**
 * 收款入口（Receive Access）—— 资金入口硬门 + 按账户来源分流入金路径（ADR-0177，SIGLA-1464 D4 / 1467 D2，
 * 原型 reducer `openReceive`）。React-free、零 IO。
 *
 * 判序：只读 ⇒ 拒（观察账户没有入金入口）· 有本机秘密而备份未完成 ⇒ 弹回备份屏（风险出现那一刻备份必须已存在）·
 * 否则 ⇒ 开，全部路径按 `RECEIVE_ROUTES` 顺序列出；「本机另一账户转入」只在本机另有能签 master 的已保存账户时列出。
 * 能进到「开」的来源都能签 master（三元下只有观察账户不能，已在第一步拒），故桥入项不再按来源过滤。
 *
 * 备份状态挂在本地钱包（`@sigla/wallet`）上、按 `vaultId` 找：同一粒 seed 派生的账户共享同一份备份状态。
 * 元数据没读回 ⇒ `pending`；本地来源却找不到钱包 ⇒ `walletMissing`（fail closed，不放出地址）。
 */
import { normalizeAddress, type Address } from "@sigla/shared-kernel";
import type { LocalWallet } from "@sigla/wallet";
import { isBackedUp } from "@sigla/wallet/server";

import { canBackup, canSignMaster, type AccountSource } from "./accountSource";
import type { SavedAccount } from "./savedAccount";

/** 入金路径，展示顺序即数组顺序（SIGLA-1467：1 → 2 → 3 → 4）。 */
export const RECEIVE_ROUTES = ["arbitrumUsdc", "unit", "otherAccount", "hyperEvmUsdc"] as const;

export type ReceiveRoute = (typeof RECEIVE_ROUTES)[number];

export type ReceiveAccess =
  /** 本地钱包元数据还在读。 */
  | { readonly kind: "pending" }
  /** 本地来源，但本机没有它的钱包元数据。 */
  | { readonly kind: "walletMissing" }
  /** 备份未完成：弹回该钱包的备份屏。 */
  | { readonly kind: "backupRequired"; readonly vaultId: Address }
  | { readonly kind: "open"; readonly routes: readonly ReceiveRoute[] };

export interface ReceiveAccessInput {
  readonly account: SavedAccount;
  readonly savedAccounts: readonly SavedAccount[];
  /** 本机本地钱包元数据；`undefined` = 还没读回。 */
  readonly localWallets: readonly LocalWallet[] | undefined;
}

function vaultIdOf(source: AccountSource): Address | undefined {
  return source.kind === "localSeed" || source.kind === "importedKey" ? source.vaultId : undefined;
}

export function receiveAccess({
  account,
  savedAccounts,
  localWallets,
}: ReceiveAccessInput): ReceiveAccess {
  const { source } = account;
  const vaultId = vaultIdOf(source);
  if (canBackup(source) && vaultId !== undefined) {
    if (localWallets === undefined) return { kind: "pending" };
    const normalized = normalizeAddress(vaultId);
    const wallet = localWallets.find((candidate) => candidate.vaultId === normalized);
    if (wallet === undefined) return { kind: "walletMissing" };
    if (!isBackedUp(wallet)) return { kind: "backupRequired", vaultId: normalized };
  }

  const hasOtherSigner = savedAccounts.some(
    (candidate) => candidate.address !== account.address && canSignMaster(candidate.source),
  );
  const routes = RECEIVE_ROUTES.filter((route) => route !== "otherAccount" || hasOtherSigner);
  return { kind: "open", routes };
}
