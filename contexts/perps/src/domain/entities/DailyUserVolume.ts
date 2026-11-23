import type BigNumber from "bignumber.js";

import { safeBN } from "@sigla/shared-kernel";

export interface DailyUserVolumeDto {
  readonly date: string;
  readonly exchange: string;
  readonly userAdd: string;
  readonly userCross: string;
}

export interface DailyUserVolumeHistory {
  readonly date: string;
  readonly exchangeVolume: BigNumber;
  readonly weightedMakerVolume: BigNumber;
  readonly weightedTakerVolume: BigNumber;
}

const VOLUME_HISTORY_DAYS = 14;

/** HL dailyUserVlm → 官方 Volume History 的最近 14 个已结束 UTC 日。 */
export function projectDailyUserVolumeHistory(
  source: ReadonlyArray<DailyUserVolumeDto>,
  currentTime: Date,
): ReadonlyArray<DailyUserVolumeHistory> {
  const currentUtcDate = currentTime.toISOString().slice(0, 10);

  // 就地 sort（不是 toSorted）：`.filter()` 已产出新数组，source 不被改；Hermes 无 toSorted。
  return source
    .filter((row) => row.date < currentUtcDate)
    .sort((left, right) => right.date.localeCompare(left.date))
    .slice(0, VOLUME_HISTORY_DAYS)
    .map((row) => ({
      date: row.date,
      exchangeVolume: safeBN(row.exchange),
      weightedMakerVolume: safeBN(row.userAdd),
      weightedTakerVolume: safeBN(row.userCross),
    }));
}
