// Fees 屏的四块档位内容（SIGLA-1158）：原价划线 · 档位 Tag + 升档进度 · Discounts applied · Perp fee schedule。
// 数据全部来自 `@sigla/perps` 的 `projectUserFeeTiers` 投影（档位表 / 当前档 / 升档距离 / 折扣），本文件只装配与格式化。
// 🔒 不在壳里抄档位表或重算判档——档位行数与数值以 HL `userFees.feeSchedule` 为准。
// 隐私（ADR-0137）：升档进度由 14D 量派生 ⇒ 遮罩时整块不渲染；档位 Tag、费率、折扣不是余额，不遮。
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import BigNumber from "bignumber.js";

import type { FeeTierRow, UserFeeTiers } from "@sigla/perps";
import { formatDiscountPercent } from "@sigla/portfolio/shell";
import { formatPercent, ratioToPercent } from "@sigla/shared-kernel";
import { useHideBalances } from "@sigla/trade-settings";

import { compactUsd } from "../../../platform/format/compactUsd";
import { Card, Row, Tag, toneClass } from "../../../ui";
import { formatAccountFeeRate } from "../feeRateDisplay";

const DASH = "—";
const MINUS = "−";
/** 进度条最小可见宽度（稿 `Math.max(2, …)`）：0 量时仍留一个小亮点，不是「没有条」。 */
const MIN_PROGRESS_PERCENT = 2;

/** 折扣比例 → 稿里的 `−5%`；0 / 缺席 = `—`（没折扣，不印 `−0%`）。 */
function discountLabel(discount: BigNumber | undefined): string {
  if (discount === undefined || discount.isZero()) return DASH;
  return `${MINUS}${formatDiscountPercent(discount)}`;
}

/** 折扣后的生效费率与牌价不同才划线——相同时再印一遍原价是噪音。 */
export function ListRateLine({
  testID,
  effective,
  list,
}: {
  testID: string;
  effective: string | undefined;
  list: string | undefined;
}) {
  if (effective === undefined || list === undefined) return null;
  const effectiveRate = new BigNumber(effective);
  const listRate = new BigNumber(list);
  if (
    !effectiveRate.isFinite() ||
    !listRate.isFinite() ||
    effectiveRate.lte(0) ||
    effectiveRate.eq(listRate)
  )
    return null;
  return (
    <Text testID={testID} className="mt-1 text-label tabular-nums text-text-3 line-through">
      {formatAccountFeeRate(list)}
    </Text>
  );
}

/** 14D Volume 卡内的档位 Tag（右上角）。 */
export function CurrentTierTag({ tiers }: { tiers: UserFeeTiers | undefined }) {
  const { i18n } = useLingui();
  const tier = tiers?.currentTier;
  if (tier === undefined) return null;
  const tierLabel = i18n._(msg({ message: `Tier ${ph({ tier })}` }));
  return (
    <View testID="fees-current-tier">
      <Tag tone="accent">{tierLabel}</Tag>
    </View>
  );
}

/** 升档进度条 + 「再交易 $X 升到 Tier N」；已在最高档 / 量被遮罩 / 无数据时不渲染。 */
export function TierUpgradeProgress({ tiers }: { tiers: UserFeeTiers | undefined }) {
  const { i18n } = useLingui();
  const hideBalances = useHideBalances();
  const next = tiers?.nextTier;
  if (next === undefined || hideBalances) return null;
  const width = BigNumber.max(ratioToPercent(next.progress), MIN_PROGRESS_PERCENT);
  const remaining = compactUsd(next.remainingUsdc);
  const nextTier = next.tier;
  const remainingLabel = i18n._(
    msg({ message: `${ph({ remaining })} more volume to reach Tier ${ph({ nextTier })}` }),
  );

  return (
    <View testID="fees-tier-progress" className="mt-3">
      <View className="h-1.5 overflow-hidden rounded-xs bg-fill-2">
        <View
          className="h-full rounded-xs bg-primary"
          style={{ width: `${formatPercent(width, 2)}%` as `${number}%` }}
        />
      </View>
      <Text testID="fees-tier-remaining" className="mt-[5px] text-label tabular-nums text-text-3">
        {remainingLabel}
      </Text>
    </View>
  );
}

export function DiscountsApplied({ tiers }: { tiers: UserFeeTiers }) {
  const { t, i18n } = useLingui();
  const staking = discountLabel(tiers.stakingDiscount?.discount);
  const referral = discountLabel(tiers.referralDiscount);
  const currentTier = tiers.currentTier;
  const tierLabel =
    currentTier === undefined ? DASH : i18n._(msg({ message: `Tier ${ph({ currentTier })}` }));

  return (
    <View testID="fees-discounts">
      <Text className="mb-2 mt-5 text-body font-semibold text-text-3">{t`Discounts applied`}</Text>
      <Card>
        <Row label={t`Volume tier`} mono={false} value={tierLabel} testID="fees-discount-tier" />
        <Row
          label={t`HYPE staking`}
          value={staking}
          tone={staking === DASH ? "neutral" : "long"}
          testID="fees-discount-staking"
        />
        <Row
          label={t`Referral code`}
          value={referral}
          tone={referral === DASH ? "neutral" : "long"}
          testID="fees-discount-referral"
        />
      </Card>
    </View>
  );
}

/** Tier 0 印上沿（`≤ $5.00M`），其余印下限（`> $5.00M`）。 */
function volumeLabel(row: FeeTierRow): string {
  if (row.tier === 0 && row.volumeUpToUsdc !== undefined) {
    return `≤ ${compactUsd(row.volumeUpToUsdc)}`;
  }
  return `> ${compactUsd(row.volumeAboveUsdc)}`;
}

function ScheduleRow({ row }: { row: FeeTierRow }) {
  const { i18n } = useLingui();
  const tier = row.tier;
  const tierLabel = row.isCurrent
    ? i18n._(msg({ message: `Tier ${ph({ tier })} · You` }))
    : i18n._(msg({ message: `Tier ${ph({ tier })}` }));
  // maker 费率 ≤ 0 = 返佣，染涨色；正费率是普通读数，不着色。
  const makerTone = toneClass(new BigNumber(row.perps.makerRate).lte(0) ? "long" : undefined);
  return (
    <View
      testID={`fees-schedule-row-${row.tier}`}
      className={`flex-row items-center border-t border-hair px-3.5 py-[11px] ${row.isCurrent ? "bg-primary-dim" : ""}`}
    >
      <Text
        className={`flex-1 text-body ${row.isCurrent ? "font-extrabold text-primary" : "font-semibold text-foreground"}`}
      >
        {tierLabel}
      </Text>
      <Text className="w-[84px] text-right text-label tabular-nums text-muted-foreground">
        {volumeLabel(row)}
      </Text>
      <Text className="w-[72px] text-right text-label tabular-nums text-foreground">
        {formatAccountFeeRate(row.perps.takerRate)}
      </Text>
      <Text className={`w-[72px] text-right text-label tabular-nums ${makerTone}`}>
        {formatAccountFeeRate(row.perps.makerRate)}
      </Text>
    </View>
  );
}

export function PerpFeeSchedule({ tiers }: { tiers: UserFeeTiers }) {
  const { t } = useLingui();
  const head = "text-label font-medium text-text-3";
  return (
    <View testID="fees-schedule">
      <Text className="mb-2 mt-5 text-body font-semibold text-text-3">{t`Perp fee schedule`}</Text>
      <Card pad="none" className="overflow-hidden">
        <View className="flex-row bg-fill-2 px-3.5 py-2.5">
          <Text className={`flex-1 ${head}`}>{t`Tier`}</Text>
          <Text className={`w-[84px] text-right ${head}`}>{t`14d Volume`}</Text>
          <Text className={`w-[72px] text-right ${head}`}>{t`Taker`}</Text>
          <Text className={`w-[72px] text-right ${head}`}>{t`Maker`}</Text>
        </View>
        {tiers.rows.map((row) => (
          <ScheduleRow key={row.tier} row={row} />
        ))}
      </Card>
    </View>
  );
}
