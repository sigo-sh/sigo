import type BigNumber from "bignumber.js";

import { safeBN } from "@sigla/shared-kernel/server";

import type { ArchiveCandle } from "../value-objects/marketData";

/** 账本层的一根 K 线（BigNumber）。 */
export interface LedgerBar {
  readonly time: number;
  readonly open: BigNumber;
  readonly high: BigNumber;
  readonly low: BigNumber;
  readonly close: BigNumber;
}

export function toLedgerBar(candle: ArchiveCandle): LedgerBar {
  return {
    time: candle.time,
    open: safeBN(candle.open),
    high: safeBN(candle.high),
    low: safeBN(candle.low),
    close: safeBN(candle.close),
  };
}
