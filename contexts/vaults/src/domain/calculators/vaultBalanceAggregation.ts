/**
 * Vault Account State 的余额：perp 侧 `USDC (Perps)` 一行 + spot 余额按 token 合并。
 *
 * 口径判官：docs/spikes/hl-parent-vault-account-state/FINDINGS.md「Balances」——
 * - Total = `Σ marginSummary.accountValue`（全部被观察地址）；
 * - Available = `Total − Σ 持仓行 Margin`（官方口径，不是 `Σwithdrawable`）。
 * spot 侧 component 持有非零余额时的官方表现未观测到，按 SIGLA-983 原规则与 perp 行并列。
 */
import BigNumber from "bignumber.js";

import { safeBN } from "@sigla/shared-kernel";

import type {
  VaultPerpBalance,
  VaultPositionRow,
  VaultSpotBalanceRow,
  VaultSpotBalanceSnapshot,
} from "../VaultAccountState";

const ZERO = new BigNumber(0);

/** 账户价值合计为零（空 vault）时不出 `USDC (Perps)` 行。 */
export function sumVaultPerpBalance(
  accountValues: readonly string[],
  positions: readonly VaultPositionRow[],
): VaultPerpBalance | null {
  const total = accountValues.reduce((sum, value) => sum.plus(safeBN(value)), ZERO);
  if (!total.isGreaterThan(0)) return null;
  const marginUsed = positions.reduce((sum, row) => sum.plus(row.margin), ZERO);
  return { total, marginUsed, available: total.minus(marginUsed) };
}

/** 同 token 跨地址求和（total / hold / entryNtl）；合计为零的 token 不出行。 */
export function aggregateVaultSpotBalances(
  balances: readonly VaultSpotBalanceSnapshot[],
): readonly VaultSpotBalanceRow[] {
  const byToken = new Map<number, VaultSpotBalanceRow>();
  for (const balance of balances) {
    const previous = byToken.get(balance.token);
    byToken.set(balance.token, {
      coin: balance.coin,
      token: balance.token,
      total: (previous?.total ?? ZERO).plus(safeBN(balance.total)),
      hold: (previous?.hold ?? ZERO).plus(safeBN(balance.hold)),
      entryNtl: (previous?.entryNtl ?? ZERO).plus(safeBN(balance.entryNtl)),
    });
  }
  return [...byToken.values()].filter((row) => !row.total.isZero());
}
