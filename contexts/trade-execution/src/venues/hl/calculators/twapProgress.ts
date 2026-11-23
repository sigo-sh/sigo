import BigNumber from "bignumber.js";

import { safeBN, type Numeric } from "@sigla/shared-kernel/server";

// 运行中 TWAP 的进度（`hl__get_orders`，SIGLA-1823）。HL REST 没有 `twapStates`（只有 WS 订阅，testnet 实测 REST 回 422），
// `twapHistory` 里的状态快照是创建时那一刻（executedSz 恒 0），故进度由该母单的子单成交（`userTwapSliceFills`）累加：
// 已成交量 = Σ sz（base）、名义额 = Σ px × sz（perp USDC / spot quote）、均价 = 名义额 ÷ 已成交量（与 App `TwapOrder` 同口径）。

export interface TwapSliceInput {
  readonly px: Numeric;
  readonly sz: Numeric;
}

export interface TwapProgress {
  readonly executedSize: BigNumber;
  readonly executedNotional: BigNumber;
  /** 还没有子单成交时 null。 */
  readonly averagePx: BigNumber | null;
}

export function summarizeTwapSlices(slices: ReadonlyArray<TwapSliceInput>): TwapProgress {
  let executedSize = new BigNumber(0);
  let executedNotional = new BigNumber(0);
  for (const slice of slices) {
    const size = safeBN(slice.sz);
    executedSize = executedSize.plus(size);
    executedNotional = executedNotional.plus(safeBN(slice.px).times(size));
  }
  return {
    executedSize,
    executedNotional,
    averagePx: executedSize.isZero() ? null : executedNotional.div(executedSize),
  };
}
