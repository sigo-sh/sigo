import type BigNumber from "bignumber.js";

import { safeBN } from "@sigla/shared-kernel";

import type { DailyUserVolumeHistory } from "../entities/DailyUserVolume";

/**
 * 14D maker volume share（百分比，0-100）：Σ weightedMakerVolume / Σ exchangeVolume。
 * 官方 Volume History 脚注的 `{share}` 占位——分母为 0（无历史 / 全 0 量）时无意义，返回 undefined。
 */
export function calculateMakerVolumeShare(
  history: ReadonlyArray<DailyUserVolumeHistory>,
): BigNumber | undefined {
  const totals = history.reduce(
    (acc, row) => ({
      maker: acc.maker.plus(row.weightedMakerVolume),
      exchange: acc.exchange.plus(row.exchangeVolume),
    }),
    { maker: safeBN(0), exchange: safeBN(0) },
  );
  if (totals.exchange.isZero()) return undefined;
  return totals.maker.dividedBy(totals.exchange).times(100);
}
