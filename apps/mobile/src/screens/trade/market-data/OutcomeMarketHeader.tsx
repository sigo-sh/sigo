// Outcome 市场头 —— 稿 trade-outcome.jsx：问题标题（最多两行）+ `Outcome` 徽标 + 当前侧概率 / 24h 涨跌，
// 点标题开选币 sheet。与 perps / spot 的 `TradeMarketHeader` 形态不同（标题可折行、无价格副行），故独立成件。
// 看图键进 Outcome 完整详情（概率图所在，outcome 没有 K 线屏）；设置入口不接：Trade settings 里是 perps 项。
import { Pressable, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { useOutcomeHeaderStats, type ActiveOutcomeMarket } from "@sigla/outcome";
import { formatPercent, withThousands } from "@sigla/shared-kernel";

import { formatDailyChange } from "../../../platform/format/dailyChange";
import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { Button, Icon, IconButton, Tag, toneClass, TradeIcon } from "../../../ui";

export function OutcomeMarketHeader({
  market,
  onPicker,
  onConvert,
  onChart,
}: {
  readonly market: ActiveOutcomeMarket;
  readonly onPicker: () => void;
  /** Convert（Split / Merge Outcome）入口，不依赖下单表单。 */
  readonly onConvert: () => void;
  /** 看图入口：进当前结果 / 侧的 Outcome 完整详情。 */
  readonly onChart: () => void;
}) {
  const colors = useThemeColors();
  const { t } = useLingui();
  const { ticker } = useOutcomeHeaderStats(market.coin, undefined, useScreenDemand());
  const change = formatDailyChange(ticker?.dailyChange, (value) =>
    market.outcomeMarket.formatOfficialPriceFormattedForDisplay(value),
  );
  const chance =
    ticker?.chancePercent == null
      ? "—"
      : `${withThousands(formatPercent(ticker.chancePercent, 0))}%`;
  // 多结果问题的标题行补上当前结果名，免得同一问题下切结果后头部看不出买的是哪一个。
  const title =
    market.browseMarket.slots.length > 1
      ? `${market.browseMarket.name} · ${market.slot.name}`
      : market.browseMarket.name;

  return (
    <View className="flex-row items-start gap-2 px-gutter pb-1">
      <Pressable
        testID="outcome-market-picker-trigger"
        accessibilityRole="button"
        accessibilityLabel={`${t`Select market`}, ${title}`}
        onPress={onPicker}
        className="-ml-1 min-w-0 flex-1 rounded-md p-1"
      >
        <View className="flex-row items-start gap-1">
          <Text
            testID="trade-active-market"
            numberOfLines={2}
            className="shrink text-body font-bold tracking-[-0.02em] text-foreground"
          >
            {title}
          </Text>
          <View className="mt-0.5">
            <Icon name="chevron-down" size={16} color={colors.mutedForeground} />
          </View>
        </View>
        <View className="mt-1 flex-row items-center gap-2">
          <Tag tone="neutral">{t({ message: "Outcome", context: "market-kind" })}</Tag>
          <Text
            testID="outcome-chance"
            className="text-caption font-semibold tabular-nums text-foreground"
          >
            {chance}
          </Text>
          <Text
            testID="market-24h-change"
            className={`text-caption font-semibold tabular-nums ${toneClass(change.tone)}`}
          >
            {change.text}
          </Text>
        </View>
      </Pressable>
      <Button
        testID="outcome-convert-trigger"
        variant="secondary"
        size="regular"
        onPress={onConvert}
      >
        {t`Convert`}
      </Button>
      <View className="-mr-2 -mt-2">
        <IconButton
          testID="outcome-chart-trigger"
          // 看图键字形与 perps / spot 头部同一件（candles 自绘图标）。
          renderIcon={(color) => <TradeIcon color={color} size={20} />}
          size={32}
          accessibilityLabel={t`Chart`}
          onPress={onChart}
        />
      </View>
    </View>
  );
}
