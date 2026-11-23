import BigNumber from "bignumber.js";

import type { EarnInterestRecord } from "../EarnInterest";
import type { LendingReserve } from "../LendingModels";

/** Your Interest Earned / Owed = value − basis（供给收息 / 借款欠息的累计部分）。 */
export function calculateAccruedInterest(position: {
  readonly value: BigNumber;
  readonly basis: BigNumber;
}): BigNumber {
  return position.value.minus(position.basis);
}

/** Σ supply 腿利息，按 token 名分组。borrow 是保证金借贷成本，不是 Earn 产品收益，不扣。 */
export function earnedByToken(
  records: ReadonlyArray<EarnInterestRecord>,
): ReadonlyMap<string, BigNumber> {
  const totals = new Map<string, BigNumber>();
  for (const record of records) {
    totals.set(record.token, (totals.get(record.token) ?? new BigNumber(0)).plus(record.earned));
  }
  return totals;
}

/**
 * 累计供给利息折 USD（现价：各 reserve `oraclePx`，与 `calculateLendingUsdTotals` 同价源）。
 * 数量为 0 的 token 不需要价格；非零 token 找不到 reserve 是数据不完整 ⇒ undefined（fail closed）。
 */
export function calculateLendingEarnedUsd(
  records: ReadonlyArray<EarnInterestRecord>,
  tokens: ReadonlyArray<{ readonly index: number; readonly name: string }>,
  reserves: ReadonlyArray<LendingReserve>,
): BigNumber | undefined {
  const indexByName = new Map(tokens.map((token) => [token.name, token.index]));
  const reserveByIndex = new Map(reserves.map((reserve) => [reserve.token, reserve]));
  let total = new BigNumber(0);
  for (const [name, earned] of earnedByToken(records)) {
    if (earned.isZero()) continue;
    const index = indexByName.get(name);
    const reserve = index === undefined ? undefined : reserveByIndex.get(index);
    if (reserve === undefined) return undefined;
    total = total.plus(earned.times(reserve.oraclePrice));
  }
  return total;
}
