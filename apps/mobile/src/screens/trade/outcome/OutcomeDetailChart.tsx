// 详情页多结果概率图（SIGLA-2167，照稿 `mobile-outcome-detail`）：整幅阶梯折线 + 终点圆点 + 右侧
// 百分比胶囊。颜色 = 结果列表胶囊同一份（多结果色板 / Yes-No 语义色），选中结果线粗且不透明。
//
// 数据由屏体统一拉（`useOutcomeProbabilityHistory` 多线），本件只吃已解析的 series 与阅览状态；
// 几何在纯函数 `outcomeDetailChartGeometry.ts` 里（含胶囊防重叠），这里只做 SVG / a11y 渲染。
import { useState } from "react";
import { Text, View, type LayoutChangeEvent } from "react-native";
import Svg, { Circle, Line, Path } from "react-native-svg";
import { Trans, useLingui } from "@lingui/react/macro";

import type { OutcomeProbabilityPoint } from "@sigla/outcome";

import { outcomeChanceText } from "../../../platform/format/outcome";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { Skeleton, StatePanel } from "../../../ui";
import {
  buildOutcomeDetailChartGeometry,
  OUTCOME_DETAIL_CHART_HEIGHT,
  OUTCOME_DETAIL_CHART_LABEL_HEIGHT,
} from "./outcomeDetailChartGeometry";

export interface OutcomeDetailChartSeries {
  readonly coin: string;
  readonly label: string;
  readonly color: string;
  readonly selected: boolean;
  readonly points: ReadonlyArray<OutcomeProbabilityPoint>;
}

export function OutcomeDetailChart({
  series,
  isLoading,
  isError,
  onRetry,
}: {
  readonly series: ReadonlyArray<OutcomeDetailChartSeries>;
  readonly isLoading: boolean;
  readonly isError: boolean;
  readonly onRetry: () => void;
}) {
  const { t } = useLingui();
  const colors = useThemeColors();
  const [width, setWidth] = useState(0);
  const hasPoints = series.some((line) => line.points.length > 0);

  const onLayout = (event: LayoutChangeEvent): void => {
    const next = event.nativeEvent.layout.width;
    if (next !== width) setWidth(next);
  };

  if (isError && !hasPoints) {
    return (
      <View className="justify-center px-gutter" style={{ height: OUTCOME_DETAIL_CHART_HEIGHT }}>
        <StatePanel
          testID="outcome-detail-chart-error"
          size="sm"
          message={t`Could not load price history.`}
          onRetry={onRetry}
        />
      </View>
    );
  }
  if (isLoading && !hasPoints) {
    return (
      <View
        testID="outcome-detail-chart-loading"
        className="px-gutter"
        style={{ height: OUTCOME_DETAIL_CHART_HEIGHT }}
      >
        <Skeleton className="size-full rounded-card bg-fill-2" />
      </View>
    );
  }
  if (!hasPoints) {
    return (
      <View
        testID="outcome-detail-chart-empty"
        className="items-center justify-center"
        style={{ height: OUTCOME_DETAIL_CHART_HEIGHT }}
      >
        <Text className="text-caption text-muted-foreground">
          <Trans>No price history yet</Trans>
        </Text>
      </View>
    );
  }

  const geometry = buildOutcomeDetailChartGeometry(series, width);
  // 未选中先画、选中最后画：高亮线永远压在上面。
  const drawOrder = [...geometry.series].sort(
    (left, right) => Number(left.selected) - Number(right.selected),
  );

  return (
    <View
      testID="outcome-detail-chart"
      onLayout={onLayout}
      style={{ height: OUTCOME_DETAIL_CHART_HEIGHT }}
    >
      {width > 0 && (
        <>
          <Svg
            width={width}
            height={OUTCOME_DETAIL_CHART_HEIGHT}
            accessibilityLabel={t`Outcome probability history`}
          >
            {geometry.grid.map((grid) => (
              <Line
                key={grid.pct}
                x1={0}
                x2={geometry.plotWidth}
                y1={grid.y}
                y2={grid.y}
                stroke={colors.hair}
                strokeWidth={1}
                strokeDasharray="3 5"
              />
            ))}
            {drawOrder.map((line) => (
              <Path
                key={`path-${line.coin}`}
                d={line.path}
                fill="none"
                stroke={line.color}
                strokeWidth={line.selected ? 3 : 2}
                strokeOpacity={line.selected ? 1 : 0.6}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            ))}
            {drawOrder.map((line) =>
              line.endPoint === null ? null : (
                <Circle
                  key={`end-${line.coin}`}
                  cx={line.endPoint.x}
                  cy={line.endPoint.y}
                  r={line.selected ? 5 : 4}
                  fill={line.color}
                  fillOpacity={line.selected ? 1 : 0.6}
                />
              ),
            )}
          </Svg>
          {geometry.series.map((line) =>
            line.endPoint === null ? null : (
              <View
                key={`label-${line.coin}`}
                testID={`outcome-detail-chart-label-${line.coin}`}
                pointerEvents="none"
                style={{
                  position: "absolute",
                  left: geometry.plotWidth + 6,
                  top: line.labelTop,
                  height: OUTCOME_DETAIL_CHART_LABEL_HEIGHT,
                  backgroundColor: line.color,
                }}
                className="justify-center rounded-full px-[7px]"
              >
                <Text className="font-mono-bold text-label" style={{ color: colors.onFill }}>
                  {outcomeChanceText(line.value)}
                </Text>
              </View>
            ),
          )}
        </>
      )}
    </View>
  );
}
