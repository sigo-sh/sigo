// 回测报告的权益图（2026-11-23 策略稿 v68 `mobile-strategy-backtest`）：策略权益实线 + 同期买入持有虚线，共用一个纵轴，三条横向
// 网格线；下面一行图例。买入持有不再占 More metrics 的格，只留在图上（两壳 More metrics 统一 6 项）。src/ui 的 AreaCurve 只画单条线，
// 底座不改（2026-11-23 范围裁决：只动策略自己的代码），这里在策略目录自建；几何在 `equityCompareGeometry`（可单测）。
import { useState } from "react";
import { Text, View, type LayoutChangeEvent } from "react-native";
import Svg, { Path } from "react-native-svg";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { equityCompareGeometry, type EquityComparePoint } from "./equityCompareGeometry";

const HEIGHT = 140;

export function BacktestEquityChart({
  points,
  coin,
}: {
  readonly points: readonly EquityComparePoint[];
  readonly coin: string;
}) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  const [width, setWidth] = useState(0);
  const onLayout = (event: LayoutChangeEvent) => {
    const next = event.nativeEvent.layout.width;
    if (next !== width) setWidth(next);
  };
  const geometry = equityCompareGeometry(points, width, HEIGHT);
  return (
    <View className="gap-[8px]" testID="strategy-backtest-equity-chart">
      <View onLayout={onLayout} style={{ height: HEIGHT }} accessibilityElementsHidden>
        {geometry === null ? null : (
          <Svg width={width} height={HEIGHT}>
            <Path
              d={geometry.grid.map((y) => `M0 ${Math.round(y)} H${width}`).join(" ")}
              stroke={colors.hair}
              strokeWidth={1}
              fill="none"
            />
            <Path
              d={geometry.hold}
              stroke={colors.text3}
              strokeWidth={1.5}
              strokeDasharray="4 3"
              fill="none"
            />
            <Path d={geometry.strategy} stroke={colors.foreground} strokeWidth={2} fill="none" />
          </Svg>
        )}
      </View>
      <View className="flex-row flex-wrap gap-x-[14px] gap-y-[4px]">
        <View className="flex-row items-center gap-[6px]">
          <View className="h-[2px] w-[14px] rounded-full bg-foreground" />
          <Text className="text-label text-muted-foreground">{t`Strategy equity`}</Text>
        </View>
        <View className="flex-row items-center gap-[6px]">
          <View className="w-[14px] border-t-2 border-dashed border-text-3" />
          <Text className="text-label text-muted-foreground">
            {i18n._(msg({ message: `Buy & hold ${ph({ coin })}` }))}
          </Text>
        </View>
      </View>
    </View>
  );
}
