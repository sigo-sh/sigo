import type BigNumber from "bignumber.js";

import type { SpotDailyChange } from "../entities/SpotTicker";

/** mid-vs-prevDayPx 日变化；不可用价格保持 null，金融减除全程 BigNumber。 */
export function calculateMidDailyChange(
  midPx: BigNumber | null,
  prevDayPx: BigNumber,
): SpotDailyChange | null {
  if (
    midPx === null ||
    !midPx.isFinite() ||
    !midPx.gt(0) ||
    !prevDayPx.isFinite() ||
    !prevDayPx.gt(0)
  ) {
    return null;
  }
  const diff = midPx.minus(prevDayPx);
  return { diff, ratio: diff.dividedBy(prevDayPx) };
}
