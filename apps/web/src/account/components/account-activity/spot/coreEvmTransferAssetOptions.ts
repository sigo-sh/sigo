import type BigNumber from "bignumber.js";

import type { CoreEvmTransferAssetOption, CoreEvmTransferDirection } from "@sigla/funds";

// 候选集的装配与估值口径归 funds（`/shell` 的 `toCoreEvmTransferAssetOptions`）。
export type { CoreEvmTransferAssetOption } from "@sigla/funds";

/** 下拉按当前方向取对应来源侧的估值（切方向估值随之变化，SIGLA-1293）。 */
export function usdcValueForDirection(
  option: CoreEvmTransferAssetOption,
  direction: CoreEvmTransferDirection,
): BigNumber | null {
  return direction === "coreToEvm" ? option.spotUsdcValue : option.evmUsdcValue;
}
