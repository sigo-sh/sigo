import type BigNumber from "bignumber.js";

import type { OutcomeTicker } from "../entities/OutcomeTicker";

export interface OutcomeDailyChange {
  readonly diff: BigNumber;
  readonly ratio: BigNumber;
}

/** 官方 Chance：当前侧正且有限的 mark × 100，不取 mid/另一侧补数。 */
export function outcomeChancePercent(mark: BigNumber | null): BigNumber | null {
  return mark !== null && mark.isFinite() && mark.isGreaterThan(0) ? mark.times(100) : null;
}

/** 官方 yce：当前侧 mark 与 prevDay；prevDay=0 时日变无定义。 */
export function outcomeDailyChange(
  mark: BigNumber | null,
  previous: BigNumber | null,
): OutcomeDailyChange | null {
  if (mark === null || previous === null || previous.isZero()) return null;
  const diff = mark.minus(previous);
  return { diff, ratio: diff.dividedBy(previous) };
}

/** 官方 trade header jne：两侧 circulatingSupply 的平均，与 browse 名义额不同。 */
export function outcomeHeaderOpenInterest(
  current: OutcomeTicker | undefined,
  opposite: OutcomeTicker | undefined,
): BigNumber | null {
  const first = current?.circulatingSupply;
  const second = opposite?.circulatingSupply;
  if (first == null || second == null) return null;
  return first.plus(second).dividedBy(2);
}
