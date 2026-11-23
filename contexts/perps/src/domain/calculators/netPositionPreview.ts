import type BigNumber from "bignumber.js";

import type { PositionDirection } from "../entities/Position";

/** 已估算净仓的展示投影；不重新计算订单数量或净仓公式。 */
export interface NetPositionPreview {
  readonly absSize: BigNumber;
  readonly direction: PositionDirection;
}

export function projectNetPosition(netSignedSize: BigNumber): NetPositionPreview | null {
  if (!netSignedSize.isFinite()) return null;
  return {
    absSize: netSignedSize.abs(),
    direction: netSignedSize.isZero() ? "flat" : netSignedSize.isPositive() ? "long" : "short",
  };
}
