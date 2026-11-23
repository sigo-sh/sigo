import type BigNumber from "bignumber.js";

import { safeBN } from "@sigla/shared-kernel";

import type { UserFees } from "./AccountDto";
import { projectDailyUserVolumeHistory } from "./DailyUserVolume";

export interface UserFeeRates {
  readonly takerRate?: string;
  readonly makerRate?: string;
}

export interface UserFeeOverview {
  readonly rollingVolumeUsdc?: BigNumber;
  readonly perps: UserFeeRates;
  readonly spot: UserFeeRates;
}

/** HL userFees → Portfolio 费率卡片与最近 14 个已完成 UTC 日成交量投影。 */
export function projectUserFeeOverview(
  userFees: Partial<UserFees> | undefined,
  currentTime: Date,
): UserFeeOverview | undefined {
  if (!userFees) return undefined;

  const history = Array.isArray(userFees.dailyUserVlm)
    ? projectDailyUserVolumeHistory(userFees.dailyUserVlm, currentTime)
    : undefined;
  const rollingVolumeUsdc = history?.reduce(
    (total, row) => total.plus(row.weightedTakerVolume).plus(row.weightedMakerVolume),
    safeBN(0),
  );

  return {
    ...(rollingVolumeUsdc === undefined ? {} : { rollingVolumeUsdc }),
    perps: {
      ...(userFees.takerRate === undefined ? {} : { takerRate: userFees.takerRate }),
      ...(userFees.makerRate === undefined ? {} : { makerRate: userFees.makerRate }),
    },
    spot: {
      ...(userFees.spotTakerRate === undefined ? {} : { takerRate: userFees.spotTakerRate }),
      ...(userFees.spotMakerRate === undefined ? {} : { makerRate: userFees.spotMakerRate }),
    },
  };
}
