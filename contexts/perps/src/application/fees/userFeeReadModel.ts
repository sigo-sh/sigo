/**
 * HL `userFees` → 费率总览 / 档位 / 成交量历史的投影（ADR-0009：公式在 domain entity，壳只格式化）。
 * 纯参数入、纯值出，经 `/shell` 给壳；「今天」所在 UTC 日由调用方给的 `at` 定。
 */
import type { UserFees } from "../../domain/entities/AccountDto";
import {
  projectDailyUserVolumeHistory,
  type DailyUserVolumeHistory,
} from "../../domain/entities/DailyUserVolume";
import {
  projectUserFeeOverview,
  type UserFeeOverview,
} from "../../domain/entities/UserFeeOverview";
import { projectUserFeeTiers, type UserFeeTiers } from "../../domain/entities/UserFeeTiers";

export interface UserFeeReadModel {
  /** 滚动 14 日成交量与 perps / spot 当前费率；`userFees` 未到 ⇒ undefined。 */
  readonly overview: UserFeeOverview | undefined;
  /** 档位表 / 当前档 / 折扣；响应没带 `feeSchedule` ⇒ undefined。 */
  readonly tiers: UserFeeTiers | undefined;
  /** 逐日成交量历史（新→旧）；`dailyUserVlm` 缺席 ⇒ 空。 */
  readonly volumeHistory: ReadonlyArray<DailyUserVolumeHistory>;
}

/** HL `userFees` → 费率总览 / 档位 / 成交量历史（`at` = 数据时刻，定「今天」所在 UTC 日）。 */
export function projectUserFeeReadModel(
  userFees: UserFees | undefined,
  at: Date,
): UserFeeReadModel {
  return {
    overview: projectUserFeeOverview(userFees, at),
    tiers: projectUserFeeTiers(userFees, at),
    volumeHistory: Array.isArray(userFees?.dailyUserVlm)
      ? projectDailyUserVolumeHistory(userFees.dailyUserVlm, at)
      : [],
  };
}
