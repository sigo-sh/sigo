/**
 * TWAP 母单进度（成交进度 / 运行时间进度，ADR-0331 §4）：两个都是 0..100 的百分数，给进度条与读数用。
 * 成交进度 = 已成交量 / 总量（钳 [0, 100]）；运行进度 = 已运行秒 / 总秒，总时长 ≤ 0 时为 0。
 */
import type BigNumber from "bignumber.js";

import { ratioToPercent, safeBN } from "@sigla/shared-kernel";

export interface TwapProgressInput {
  readonly executedSize: BigNumber;
  readonly size: BigNumber;
  readonly elapsedSeconds: number;
  readonly totalSeconds: number;
}

export interface TwapProgress {
  /** 成交进度百分数（BigNumber，已钳 [0, 100]）。 */
  readonly filledPercent: BigNumber;
  /** 运行时间进度百分数（number，供样式宽度）。 */
  readonly elapsedPercent: number;
}

export function twapProgress(input: TwapProgressInput): TwapProgress {
  const { executedSize, size, elapsedSeconds, totalSeconds } = input;
  const raw = size.gt(0) ? ratioToPercent(safeBN(executedSize).div(size)) : safeBN(0);
  const filledPercent = raw.lt(0) ? safeBN(0) : raw.gt(100) ? safeBN(100) : raw;
  const elapsedPercent =
    totalSeconds > 0 ? ratioToPercent(safeBN(elapsedSeconds).div(totalSeconds)).toNumber() : 0;
  return { filledPercent, elapsedPercent };
}
