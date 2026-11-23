/**
 * Vault Account State 投影：被观察地址集合的 HL 账户快照 → 余额行 + 净持仓行。
 *
 * Parent Vault 与普通 vault 走同一条路径（后者的地址集合只有自身），不写特判；
 * 合并口径见 `domain/calculators/vaultPositionAggregation.ts` 与 `vaultBalanceAggregation.ts`。
 */
import { isValidAddress, type Address } from "@sigla/shared-kernel";

import {
  aggregateVaultSpotBalances,
  sumVaultPerpBalance,
} from "../domain/calculators/vaultBalanceAggregation";
import { aggregateVaultPositions } from "../domain/calculators/vaultPositionAggregation";
import type { VaultDetail } from "../domain/Vault";
import type {
  VaultAccountState,
  VaultAddressSnapshot,
  VaultPositionRow,
} from "../domain/VaultAccountState";

/** 被观察地址集合：vault 自身在首位，其后是全部 Component Vault（普通 vault 为空）。 */
export function vaultAccountAddresses(
  vaultAddress: Address,
  componentVaultAddresses: readonly Address[],
): readonly Address[] {
  const normalized = vaultAddress.toLowerCase();
  return [
    vaultAddress,
    ...componentVaultAddresses.filter((address) => address.toLowerCase() !== normalized),
  ];
}

const NO_ADDRESSES: readonly Address[] = [];

/** 详情 → 被观察地址集合；详情未到或 id 不是合法地址时为空（hook 据此不取数）。 */
export function observedVaultAddresses(
  detail: Pick<VaultDetail, "id" | "componentVaultAddresses"> | null | undefined,
): readonly Address[] {
  return detail && isValidAddress(detail.id)
    ? vaultAccountAddresses(detail.id, detail.componentVaultAddresses)
    : NO_ADDRESSES;
}

/**
 * 持仓行按快照仓位价值降序（官方缺省 Position Value 降序，SIGLA-989）：两壳拿到的就是同一份缺省顺序，
 * 不各自排一遍。`comparedTo` 只在 NaN 时回 null，快照值恒有限，按相等处理。
 */
function byPositionValueDesc(a: VaultPositionRow, b: VaultPositionRow): number {
  return b.snapshotPositionValue.comparedTo(a.snapshotPositionValue) ?? 0;
}

export function projectVaultAccountState(
  snapshots: readonly VaultAddressSnapshot[],
): VaultAccountState {
  const positions = [
    ...aggregateVaultPositions(
      snapshots.flatMap((snapshot) => snapshot.perp?.positions ?? []),
      snapshots.length > 1,
    ),
  ].sort(byPositionValueDesc);
  return {
    addresses: snapshots.map((snapshot) => snapshot.address),
    positions,
    perpBalance: sumVaultPerpBalance(
      snapshots.flatMap((snapshot) => (snapshot.perp ? [snapshot.perp.accountValue] : [])),
      positions,
    ),
    spotBalances: aggregateVaultSpotBalances(snapshots.flatMap((snapshot) => snapshot.spot ?? [])),
  };
}
