import type BigNumber from "bignumber.js";

import { safeBN } from "@sigla/shared-kernel";

/**
 * 当前持有 vault 的累计 PnL（USD，带符号）= Σ followerState.allTimePnl（已实现 + 未实现）。
 * `null` = 该 vault 对此用户无 followerState（视为 0）；已完全退出的 vault 不在输入里（已知限制）。
 */
export function sumVaultAllTimePnl(allTimePnls: ReadonlyArray<string | null>): BigNumber {
  return allTimePnls.reduce<BigNumber>(
    (sum, pnl) => (pnl === null ? sum : sum.plus(safeBN(pnl))),
    safeBN(0),
  );
}
