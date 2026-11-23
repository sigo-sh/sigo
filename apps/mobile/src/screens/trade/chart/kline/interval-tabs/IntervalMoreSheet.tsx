// 周期条 `More` 承载的其余九档（对照 mockup screen-chart.jsx 的 `More ⌄`）——
// 周期条只摆稿的五档，完整 14 档（SIGLA-476）一档不少地收在这里。
// body 不自关（ADR-0233）：选中只回调，sheet 由 `IntervalTabs` 持有并关闭。
import { Pressable, Text, View } from "react-native";
import { Trans } from "@lingui/react/macro";

import type { TradingViewResolution } from "@sigla/charting-library/datafeed";

import { useThemeColors } from "../../../../../platform/theme/useThemeColors";
import { Icon, SheetHeader } from "../../../../../ui";
import { OVERFLOW_KLINE_INTERVALS } from "../intervals";

interface IntervalMoreSheetProps {
  readonly value: TradingViewResolution;
  readonly onSelect: (res: TradingViewResolution) => void;
}

export function IntervalMoreSheet({ value, onSelect }: IntervalMoreSheetProps) {
  const colors = useThemeColors();

  return (
    <View testID="chart-interval-more-sheet">
      <SheetHeader title={<Trans>Interval</Trans>} />
      <View className="px-5">
        <View accessibilityRole="radiogroup">
          {OVERFLOW_KLINE_INTERVALS.map((interval) => {
            const selected = value === interval.res;
            return (
              <Pressable
                key={interval.res}
                accessibilityRole="radio"
                accessibilityLabel={interval.label}
                accessibilityState={{ selected }}
                testID={`chart-interval-option-${interval.label}`}
                onPress={() => onSelect(interval.res)}
                className="flex-row items-center justify-between border-b border-hair py-3.5"
              >
                <Text
                  className={
                    selected
                      ? "text-title font-mono-bold text-primary"
                      : "text-title font-mono-bold text-foreground"
                  }
                >
                  {interval.display}
                </Text>
                {selected && <Icon name="checkmark" size={18} color={colors.primary} />}
              </Pressable>
            );
          })}
        </View>
      </View>
    </View>
  );
}
