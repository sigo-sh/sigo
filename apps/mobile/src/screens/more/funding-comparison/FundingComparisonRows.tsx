// Funding Comparison 的列头与卡片行。web 七列宽表在移动端收成卡片行：
// 币名 + 收藏星 + HL OI / 三所费率 / 两个 Arb；换算与三色判定全走 `@sigla/perps` 的读模型 hook，本文件只渲染。
import { Pressable, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type {
  FundingComparisonOrdering,
  FundingComparisonRateCell,
  FundingComparisonRow,
  FundingTimeHorizon,
} from "@sigla/perps";
import { fundingComparisonArbCell, fundingComparisonRateCell } from "@sigla/perps/shell";

import { trendTone } from "../../../platform/format/signedTone";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { Icon, SortControl, Stat } from "../../../ui";
import { formatFundingOi, formatFundingRate } from "./fundingComparisonFormat";

/** 资金费率格的涨跌色（无 tone = 中性）。 */
function toneOf({ tone }: FundingComparisonRateCell) {
  return tone === undefined ? "neutral" : trendTone(tone);
}

export function FundingComparisonColumnHeader({
  ordering,
  sortLabel,
  onOpenSort,
  onFlipDirection,
}: {
  readonly ordering: FundingComparisonOrdering;
  readonly sortLabel: string;
  readonly onOpenSort: () => void;
  readonly onFlipDirection: () => void;
}) {
  const { t } = useLingui();
  return (
    <View className="flex-row items-center justify-between gap-2.5 px-1 pb-1.5">
      <Text className="text-label font-medium text-muted-foreground">{t`Sort by`}</Text>
      <SortControl
        testID="funding-comparison-sort"
        label={sortLabel}
        direction={ordering.direction}
        onPressLabel={onOpenSort}
        onToggleDirection={onFlipDirection}
      />
    </View>
  );
}

export function FundingComparisonCardRow({
  row,
  horizon,
  isFavorite,
  first,
  onPress,
  onToggleFavorite,
}: {
  readonly row: FundingComparisonRow;
  readonly horizon: FundingTimeHorizon;
  readonly isFavorite: boolean;
  readonly first: boolean;
  readonly onPress: () => void;
  readonly onToggleFavorite: () => void;
}) {
  const { t } = useLingui();
  const colors = useThemeColors();
  const hl = fundingComparisonRateCell(row.hlHourlyRate, horizon);
  const binance = fundingComparisonRateCell(row.binanceHourlyRate, horizon);
  const bybit = fundingComparisonRateCell(row.bybitHourlyRate, horizon);
  const binanceArb = fundingComparisonArbCell(row.hlHourlyRate, row.binanceHourlyRate, horizon);
  const bybitArb = fundingComparisonArbCell(row.hlHourlyRate, row.bybitHourlyRate, horizon);
  const id = row.coin;
  return (
    <View className={`flex-row items-stretch ${first ? "" : "border-t border-hair"}`}>
      <Pressable
        testID={`funding-comparison-favorite-${id}`}
        accessibilityRole="checkbox"
        accessibilityLabel={isFavorite ? t`Remove from favorites` : t`Add to favorites`}
        accessibilityState={{ checked: isFavorite }}
        hitSlop={8}
        onPress={onToggleFavorite}
        className="w-8 items-center pt-[14px]"
      >
        <Icon
          accessible={false}
          name={isFavorite ? "star" : "star-outline"}
          size={16}
          color={isFavorite ? colors.warning : colors.text3}
        />
      </Pressable>
      <Pressable
        testID={`funding-comparison-row-${id}`}
        accessibilityRole="button"
        accessibilityLabel={`${id}-USDC`}
        onPress={onPress}
        className="min-w-0 flex-1 gap-2 py-[11px] pr-1"
      >
        <View className="flex-row items-center justify-between gap-2">
          <Text
            numberOfLines={1}
            className="min-w-0 flex-1 font-mono-bold text-body text-foreground"
          >
            {`${id}-USDC`}
          </Text>
          <Text
            testID={`funding-comparison-oi-${id}`}
            numberOfLines={1}
            className="shrink-0 font-mono text-label text-muted-foreground"
          >
            {`${t`Hyperliquid OI`} ${formatFundingOi(row.oiUsd)}`}
          </Text>
        </View>
        <View className="flex-row gap-2">
          <Stat
            mono
            className="min-w-0 flex-1"
            testID={`funding-comparison-hl-${id}`}
            label={t`Hyperliquid`}
            value={formatFundingRate(hl.rate)}
            tone={toneOf(hl)}
          />
          <Stat
            mono
            className="min-w-0 flex-1"
            testID={`funding-comparison-binance-${id}`}
            label={t`Binance`}
            value={formatFundingRate(binance.rate)}
            tone={toneOf(binance)}
          />
          <Stat
            mono
            className="min-w-0 flex-1"
            testID={`funding-comparison-bybit-${id}`}
            label={t`Bybit`}
            value={formatFundingRate(bybit.rate)}
            tone={toneOf(bybit)}
          />
        </View>
        <View className="flex-row gap-2">
          <Stat
            mono
            className="min-w-0 flex-1"
            testID={`funding-comparison-binance-arb-${id}`}
            label={t`Binance-HL Arb`}
            value={formatFundingRate(binanceArb.arb)}
          />
          <Stat
            mono
            className="min-w-0 flex-1"
            testID={`funding-comparison-bybit-arb-${id}`}
            label={t`Bybit-HL Arb`}
            value={formatFundingRate(bybitArb.arb)}
          />
        </View>
      </Pressable>
    </View>
  );
}
