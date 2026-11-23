import type BigNumber from "bignumber.js";

import { safeBN } from "@sigla/shared-kernel";

import { applyDiscount, resolveFeeTierIndex } from "../calculators/feeTier";
import type { UserFees } from "./AccountDto";
import { projectUserFeeOverview } from "./UserFeeOverview";

/** 档位表里一对费率：档位行恒有值（与可缺席的 `UserFeeRates` 不同）。 */
export interface FeeTierRates {
  readonly takerRate: string;
  readonly makerRate: string;
}

/** 档位表一行。费率已叠加 staking 折扣（与官方 Fee Schedule 表一致），**不含** referral 折扣。 */
export interface FeeTierRow {
  /** 0 = 基准档（顶层 cross/add），1..N = `tiers.vip[i]`。 */
  readonly tier: number;
  /** 进入本档须**严格超过**的 14D 加权量（Tier 0 = 0）。 */
  readonly volumeAboveUsdc: BigNumber;
  /** 本档上沿（= 下一档 cutoff，含）；最高档缺席。 */
  readonly volumeUpToUsdc?: BigNumber;
  readonly perps: FeeTierRates;
  readonly spot: FeeTierRates;
  /** 用户当前 14D 加权量落在本档；量未知时恒 false。 */
  readonly isCurrent: boolean;
}

/** maker 返佣档位表一行（本票不判用户当前 mm 档，故无 isCurrent）。 */
export interface MakerRebateTierRow {
  readonly tier: number;
  /** 14D maker 量占全网比例须超过的下限（0–1 小数）。 */
  readonly makerShareAbove: BigNumber;
  readonly makerRate: string;
}

export interface FeeTierUpgrade {
  readonly tier: number;
  readonly cutoffUsdc: BigNumber;
  /** 还差多少量升到 `tier`（> 0；升档须严格超过 cutoff，故下一美分才真正升档）。 */
  readonly remainingUsdc: BigNumber;
  /** 14D 加权量 / cutoff，夹在 [0, 1]（官方 trial 进度条同口径）。 */
  readonly progress: BigNumber;
}

export interface UserFeeTiers {
  readonly rows: ReadonlyArray<FeeTierRow>;
  readonly rebateRows: ReadonlyArray<MakerRebateTierRow>;
  /** 当前 vip 档；14D 量未知时缺席。 */
  readonly currentTier?: number;
  /** 下一档与距离；已在最高档或量未知时缺席。 */
  readonly nextTier?: FeeTierUpgrade;
  /** 当前档折扣前的牌价（原价划线用）：未叠 staking / referral；量未知时缺席。 */
  readonly listRates?: { readonly perps: FeeTierRates; readonly spot: FeeTierRates };
  /** staking 折扣；响应没带 `activeStakingDiscount` 时缺席（不是 0）。 */
  readonly stakingDiscount?: { readonly discount: BigNumber };
  /** referral 折扣比例；响应没带时缺席。0 = 未绑码 / 已超 $25M。 */
  readonly referralDiscount?: BigNumber;
}

/**
 * HL userFees → Fee Schedule 档位表 / 当前档 / 升档距离 / 折扣（SIGLA-1158）。
 *
 * 并列于 `projectUserFeeOverview`（生效费率），不改其语义。`feeSchedule` 缺失（旧 fixture）返回 undefined。
 * 判档口径见 `calculators/feeTier.ts`；14D 加权量沿用 `projectUserFeeOverview`（`dailyUserVlm` 的
 * userCross + userAdd 已由 HL 加权，客户端不再乘 2，见 spike FINDINGS）。
 */
export function projectUserFeeTiers(
  userFees: Partial<UserFees> | undefined,
  currentTime: Date,
): UserFeeTiers | undefined {
  const schedule = userFees?.feeSchedule;
  if (!userFees || !schedule) return undefined;

  const volume = projectUserFeeOverview(userFees, currentTime)?.rollingVolumeUsdc;
  const vip = schedule.tiers?.vip ?? [];
  const cutoffs = vip.map((tier) => safeBN(tier.ntlCutoff));
  const currentTier = volume === undefined ? undefined : resolveFeeTierIndex(volume, cutoffs);

  const stakingDiscount = userFees.activeStakingDiscount
    ? { discount: safeBN(userFees.activeStakingDiscount.discount) }
    : undefined;
  const staking = stakingDiscount?.discount ?? safeBN(0);

  const base = [
    {
      cross: schedule.cross,
      add: schedule.add,
      spotCross: schedule.spotCross,
      spotAdd: schedule.spotAdd,
    },
    ...vip,
  ];
  const rows = base.map<FeeTierRow>((rates, tier) => {
    const upTo = cutoffs[tier];
    return {
      tier,
      volumeAboveUsdc: tier === 0 ? safeBN(0) : (cutoffs[tier - 1] ?? safeBN(0)),
      ...(upTo === undefined ? {} : { volumeUpToUsdc: upTo }),
      perps: {
        takerRate: applyDiscount(rates.cross, staking),
        makerRate: applyDiscount(rates.add, staking),
      },
      spot: {
        takerRate: applyDiscount(rates.spotCross, staking),
        makerRate: applyDiscount(rates.spotAdd, staking),
      },
      isCurrent: tier === currentTier,
    };
  });

  const listing = currentTier === undefined ? undefined : base[currentTier];
  const nextCutoff = currentTier === undefined ? undefined : cutoffs[currentTier];
  const nextTier =
    volume === undefined || currentTier === undefined || nextCutoff === undefined
      ? undefined
      : {
          tier: currentTier + 1,
          cutoffUsdc: nextCutoff,
          remainingUsdc: nextCutoff.minus(volume),
          progress: clampRatio(volume.dividedBy(nextCutoff)),
        };

  return {
    rows,
    rebateRows: (schedule.tiers?.mm ?? []).map((tier, index) => ({
      tier: index + 1,
      makerShareAbove: safeBN(tier.makerFractionCutoff),
      makerRate: tier.add,
    })),
    ...(currentTier === undefined ? {} : { currentTier }),
    ...(nextTier === undefined ? {} : { nextTier }),
    ...(listing === undefined
      ? {}
      : {
          listRates: {
            perps: { takerRate: listing.cross, makerRate: listing.add },
            spot: { takerRate: listing.spotCross, makerRate: listing.spotAdd },
          },
        }),
    ...(stakingDiscount === undefined ? {} : { stakingDiscount }),
    ...(userFees.activeReferralDiscount === undefined
      ? {}
      : { referralDiscount: safeBN(userFees.activeReferralDiscount) }),
  };
}

function clampRatio(ratio: BigNumber): BigNumber {
  if (ratio.lt(0)) return safeBN(0);
  return ratio.gt(1) ? safeBN(1) : ratio;
}
