// 图表类型选择列表——「图表设置」sheet 的 `Chart type` 行叠放打开的子选择器（ADR-0233，sheet 归 `ChartSettingsSheet`）。
// body 不自关：选中只回调，关闭由持有者裁决。
// 稿的周期条右端只有一枚 sliders 图标，没有常驻的图表类型按钮，故不再有独立 trigger 组件。
import { Pressable, Text, useWindowDimensions, View } from "react-native";
import { Trans } from "@lingui/react/macro";

import { useThemeColors } from "../../../../../platform/theme/useThemeColors";
import { Icon, sheetBodyListMaxHeight, SheetHeader, SheetScrollView } from "../../../../../ui";
import { CHART_TYPES, type ChartType } from "../chartControls";
import { useChartTypeLabels } from "./chartTypeLabels";

interface ChartTypeSheetProps {
  readonly value: ChartType;
  readonly onSelect: (type: ChartType) => void;
}

export function ChartTypeSheet({ value, onSelect }: ChartTypeSheetProps) {
  const colors = useThemeColors();
  const labels = useChartTypeLabels();
  const { height } = useWindowDimensions();

  return (
    <View testID="chart-type-sheet">
      <SheetHeader title={<Trans>Chart type</Trans>} />
      <SheetScrollView
        underHeader
        style={{ maxHeight: sheetBodyListMaxHeight(height) }}
        contentContainerClassName="px-5"
      >
        <View accessibilityRole="radiogroup">
          {CHART_TYPES.map(({ type }) => {
            const selected = value === type;
            const label = labels[type];
            return (
              <Pressable
                key={type}
                accessibilityRole="radio"
                accessibilityLabel={label}
                accessibilityValue={{ text: label }}
                accessibilityState={{ selected }}
                testID={`chart-type-option-${type}`}
                onPress={() => onSelect(type)}
                className="flex-row items-center justify-between border-b border-hair py-3.5"
              >
                <Text
                  className={
                    selected
                      ? "text-title font-bold text-primary"
                      : "text-title font-bold text-foreground"
                  }
                >
                  {label}
                </Text>
                {selected && <Icon name="checkmark" size={18} color={colors.primary} />}
              </Pressable>
            );
          })}
        </View>
      </SheetScrollView>
    </View>
  );
}
