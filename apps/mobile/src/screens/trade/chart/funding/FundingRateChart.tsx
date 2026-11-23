// 资金费率双系列折线（费率 + 累计）—— 手搓 react-native-svg，沿用 mobile 图表原语惯例（ADR-0040）。
//
// 手势读数（SIGLA-635 / ADR-0120 决策 2）：拖动出十字线 + 交点 + 时间戳，两条序列各读各的值。
// 范式定死为 `"worklet"` 纯函数 + RNGH + SharedValue，零新增依赖——命中测试复用 `ui/chartScrubMath`
// （SIGLA-634 抽出，概率图同款），读数文案表在 `fundingScrubReadings`（渲染期备好），视觉件在
// `ui/ChartScrubLayer`（色随符号的读数留在 `FundingScrubLayer`），**scrub 路径上零 `runOnJS`**。
import { useState } from "react";
import { Text, View, type LayoutChangeEvent } from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import { useSharedValue, type SharedValue } from "react-native-reanimated";
import Svg, { Line, Path, Polyline } from "react-native-svg";
import { useLingui } from "@lingui/react/macro";

import type { AggregatedMarketFundingRate, MarketFundingRange } from "@sigla/perps";
import {
  formatChartDate,
  formatRatioPercent,
  ratioToPercent,
  withThousands,
} from "@sigla/shared-kernel";

import { useThemeColors } from "../../../../platform/theme/useThemeColors";
import {
  NO_HIT,
  pointsToPolyline,
  ScrubCrosshair,
  ScrubDot,
  ScrubTimestamp,
  useChartScrubGesture,
  type CurvePoint,
  type ScrubTrack,
} from "../../../../ui";
import { fundingChartGeometry, type FundingChartGeometry } from "./fundingChartGeometry";
import { FundingScrubReadout } from "./FundingScrubLayer";
import { fundingScrubReadings, isBelowZeroAxis } from "./fundingScrubReadings";
import { fundingSignDotPaths, type FundingSignDot } from "./fundingSignDots";

const CHART_HEIGHT = 72;

interface FundingRateChartProps {
  readonly rows: ReadonlyArray<AggregatedMarketFundingRate>;
  readonly range: MarketFundingRange;
}

interface SeriesPlotProps {
  readonly accessibilityLabel: string;
  readonly width: number;
  readonly geometry: FundingChartGeometry;
  readonly signDots: readonly FundingSignDot[];
  readonly color: string;
  /** 两条序列共用的命中索引：拖任意一条，两条一起读。 */
  readonly scrubIndex: SharedValue<number>;
  readonly testID: string;
}

function formatFundingPercent(value: AggregatedMarketFundingRate["fundingRate"]): string {
  return `${withThousands(formatRatioPercent(value, 4))}%`;
}

/** 几何点与行数据 zip 成带符号的标记点；单点时 geometry 会复制成两点，多出来那点无对应行 → 丢弃。 */
function signDotsOf(
  points: readonly CurvePoint[],
  rows: ReadonlyArray<AggregatedMarketFundingRate>,
): readonly FundingSignDot[] {
  return points.flatMap((point, index) => {
    const row = rows[index];
    return row === undefined ? [] : [{ ...point, isNegative: row.fundingRate.isNegative() }];
  });
}

function SeriesPlot({
  accessibilityLabel,
  width,
  geometry,
  signDots,
  color,
  scrubIndex,
  testID,
}: SeriesPlotProps) {
  const colors = useThemeColors();
  // 正负各一条 path：两色无法共享一个节点，但节点数与点数解耦（168 → ≤2）。
  const signDotPaths = fundingSignDotPaths(signDots);
  const track: ScrubTrack = { index: scrubIndex, points: geometry.points };
  // 两条序列各挂一只手势（一个 Gesture 实例不能挂两处），写的却是同一个索引。
  const pan = useChartScrubGesture({
    index: scrubIndex,
    points: geometry.points,
    plotWidth: width,
  });

  return (
    <GestureDetector gesture={pan}>
      <View
        testID={testID}
        className="h-[72px] overflow-hidden rounded-md bg-background"
        accessible
        accessibilityRole="image"
        accessibilityLabel={accessibilityLabel}
      >
        {width > 0 && geometry.points.length > 0 && (
          <Svg width={width} height={CHART_HEIGHT} accessible={false}>
            <Line
              x1={0}
              x2={width}
              y1={geometry.zeroY}
              y2={geometry.zeroY}
              stroke={colors.text3}
              strokeDasharray="3 4"
              strokeWidth={1}
            />
            <Polyline
              points={pointsToPolyline(geometry.points)}
              fill="none"
              stroke={color}
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
            {signDotPaths.positive !== "" && <Path d={signDotPaths.positive} fill={colors.long} />}
            {signDotPaths.negative !== "" && <Path d={signDotPaths.negative} fill={colors.short} />}
            {/* 本图无上下留白，十字线贯穿全高（概率图那边是 padTop → padTop+绘图区高）。 */}
            <ScrubCrosshair
              track={track}
              top={0}
              bottom={CHART_HEIGHT}
              color={colors.mutedForeground}
            />
            {/* 交点 y 直接取该序列自己的点（不传 `ys`）⇒ 两条序列各贴各的线。 */}
            <ScrubDot track={track} r={3.2} color={color} />
          </Svg>
        )}
      </View>
    </GestureDetector>
  );
}

export function FundingRateChart({ rows, range }: FundingRateChartProps) {
  const colors = useThemeColors();
  const { i18n, t } = useLingui();
  // 两条序列与底部时间轴同宽同 x 空间，故只量一次：十字线要在两图之间对得上就不能各量各的。
  const [width, setWidth] = useState(0);
  const scrubIndex = useSharedValue(NO_HIT);

  // BigNumber 到 number 只发生在 SVG 展示边界，后续运算均是像素几何。
  const fundingValues = rows.map((row) => ratioToPercent(row.fundingRate).toNumber());
  const cumulativeValues = rows.map((row) => ratioToPercent(row.cumulativeFundingRate).toNumber());
  const fundingGeometry = fundingChartGeometry(fundingValues, width, CHART_HEIGHT);
  const cumulativeGeometry = fundingChartGeometry(cumulativeValues, width, CHART_HEIGHT);
  // 时间戳与两端刻度同一套格式：同一条时间轴上不该出现两种写法。
  const readings = fundingScrubReadings(rows, {
    time: (time) => formatChartDate(time, i18n.locale, { withTime: range !== "1d" }),
    rate: formatFundingPercent,
  });

  // onLayout 是事件回调（非渲染期），setState 安全；同值不写避免多余重渲。
  function onLayout(e: LayoutChangeEvent) {
    const next = e.nativeEvent.layout.width;
    if (next !== width) setWidth(next);
  }

  const first = rows[0];
  const last = rows[rows.length - 1];
  if (first === undefined || last === undefined) return null;

  const fundingRateLabel = t`Funding rate`;
  const cumulativeFundingRateLabel = t`Cumulative Funding Rate`;
  const startTime = formatChartDate(first.time, i18n.locale, { withTime: range !== "1d" });
  const endTime = formatChartDate(last.time, i18n.locale, { withTime: range !== "1d" });

  return (
    <View testID="funding-history-chart" className="gap-3" onLayout={onLayout}>
      <View className="gap-1.5">
        {/* 读数本体是 UI 线程直写的只读 TextInput（不进无障碍焦点），末值由行级 label 补给读屏。 */}
        <View
          className="flex-row items-center justify-between"
          accessible
          accessibilityRole="text"
          accessibilityLabel={`${fundingRateLabel} ${formatFundingPercent(last.fundingRate)}`}
        >
          <Text className="text-caption font-semibold text-foreground">{fundingRateLabel}</Text>
          <FundingScrubReadout
            index={scrubIndex}
            series={readings.funding}
            fallback={formatFundingPercent(last.fundingRate)}
            isFallbackNegative={isBelowZeroAxis(last.fundingRate)}
            className="w-[76px] text-right text-caption font-semibold tabular-nums"
            testID="funding-rate-readout"
          />
        </View>
        <View className="flex-row gap-4">
          <View
            testID="funding-positive-key"
            className="flex-row items-center gap-1.5"
            accessible
            accessibilityRole="text"
            accessibilityLabel={t`Positive`}
          >
            <View className="h-2 w-2 rounded-full bg-long" accessible={false} />
            <Text className="font-normal text-caption text-muted-foreground">{t`Positive`}</Text>
          </View>
          <View
            testID="funding-negative-key"
            className="flex-row items-center gap-1.5"
            accessible
            accessibilityRole="text"
            accessibilityLabel={t`Negative`}
          >
            <View className="h-2 w-2 rounded-full bg-short" accessible={false} />
            <Text className="font-normal text-caption text-muted-foreground">{t`Negative`}</Text>
          </View>
        </View>
        <SeriesPlot
          accessibilityLabel={`${fundingRateLabel}. ${startTime} – ${endTime}`}
          width={width}
          geometry={fundingGeometry}
          signDots={signDotsOf(fundingGeometry.points, rows)}
          color={colors.mutedForeground}
          scrubIndex={scrubIndex}
          testID="funding-rate-series"
        />
      </View>

      <View className="gap-1.5">
        <View
          className="flex-row items-center justify-between"
          accessible
          accessibilityRole="text"
          accessibilityLabel={`${cumulativeFundingRateLabel} ${formatFundingPercent(last.cumulativeFundingRate)}`}
        >
          <View className="flex-row items-center gap-2">
            <View className="h-0.5 w-5 bg-primary" />
            <Text className="text-caption font-semibold text-foreground">
              {cumulativeFundingRateLabel}
            </Text>
          </View>
          <FundingScrubReadout
            index={scrubIndex}
            series={readings.cumulative}
            fallback={formatFundingPercent(last.cumulativeFundingRate)}
            isFallbackNegative={isBelowZeroAxis(last.cumulativeFundingRate)}
            className="w-[76px] text-right text-caption font-semibold tabular-nums"
            testID="cumulative-funding-rate-readout"
          />
        </View>
        <SeriesPlot
          accessibilityLabel={`${cumulativeFundingRateLabel}. ${startTime} – ${endTime}`}
          width={width}
          geometry={cumulativeGeometry}
          signDots={[]}
          color={colors.primary}
          scrubIndex={scrubIndex}
          testID="cumulative-funding-rate-series"
        />
      </View>

      <View className="flex-row justify-between">
        <Text
          testID="funding-time-start"
          className="font-normal text-caption tabular-nums text-text-3"
        >
          {startTime}
        </Text>
        <Text
          testID="funding-time-end"
          className="font-normal text-caption tabular-nums text-text-3"
        >
          {endTime}
        </Text>
        {/* 时间戳盖在时间轴那一行上；未 scrub 时 opacity 0，不占位也不吃触摸。 */}
        <ScrubTimestamp
          track={{ index: scrubIndex, points: fundingGeometry.points }}
          timestamps={readings.timestamps}
          plotWidth={width}
          className="w-[112px] text-center font-normal text-caption tabular-nums text-text-3"
          paddingClassName="px-1"
          testID="funding-scrub-time"
          textTestID="funding-scrub-time-text"
        />
      </View>
    </View>
  );
}
