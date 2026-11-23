// 概率历史折线（照稿 pred-core.jsx `ProbChart`）—— 手搓 react-native-svg，沿用 mobile 图表原语惯例（ADR-0040）。
//
// 多线共用一套域（时间 + 纵轴上界）由内核给：`probabilityTimeExtent` / `probabilityAxisMax`
// （后者的两套规则——多线恒 [0,1]、单线取 nice 档——是实测出来的官方轴形态，别在壳里另拍一套）。
// 几何换算在 `probabilityCurveMath`（纯函数 + 单测）；本组件只接线 onLayout 测宽 + 渲 SVG。
//
// 手势读数（SIGLA-634 / ADR-0120 决策 2）：拖动出十字线 + 时间戳 + 每线读数 chip，图例数字跟随。
// 范式定死为 `"worklet"` 纯函数 + RNGH + SharedValue，零新增依赖——命中测试与 chip 避让在
// `chartScrubMath`，读数文案表在 `probabilityScrubReadings`（渲染期备好），视觉件在
// `ui/ChartScrubLayer`（多线 chip 留在 `ProbabilityScrubLayer`），**scrub 路径上零 `runOnJS`**。
import { Fragment, useId, useState } from "react";
import { Text, View, type LayoutChangeEvent } from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import type { SharedValue } from "react-native-reanimated";
import Svg, { Circle, Defs, Line, LinearGradient, Path, Stop } from "react-native-svg";

import type { ProbabilitySeries } from "@sigla/prediction";
import {
  probabilityAxisMax,
  probabilityAxisTicks,
  probabilityTimeExtent,
} from "@sigla/prediction/shell";
import { formatRatioPercent, withThousands } from "@sigla/shared-kernel";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import {
  ScrubCrosshair,
  ScrubDot,
  ScrubTimestamp,
  stackReadoutYByAnchor,
  useChartScrubGesture,
  type ScrubTrack,
} from "../../../ui";
import { outcomeColor } from "../predictionPalette";
import {
  pointsToAreaPath,
  pointsToLinePath,
  probabilityCurvePoints,
  probabilityToY,
  type CurvePoint,
  type ProbabilityPlotBox,
} from "./probabilityCurveMath";
import { ScrubChip } from "./ProbabilityScrubLayer";
import type { ProbabilityScrubReadings } from "./probabilityScrubReadings";

/** 右侧刻度栏宽（`100%` 的字宽 + 呼吸）。 */
const AXIS_GUTTER = 34;
const PAD_TOP = 8;
const PAD_BOTTOM = 6;
/** 读数 chip 的最小垂直间距（多腿概率贴在一起时逐个下压错开）。 */
const CHIP_MIN_GAP = 18;
/** chip 自身半高——摞的上下边界要按它内缩，否则 chip 会探出绘图区。 */
const CHIP_HALF_HEIGHT = 9;

/** 一条线画出来所需的一切：几何 + 配色 + 该线在各锚点索引上的读数。 */
interface PlottedLine {
  readonly tokenId: string;
  readonly label: string;
  readonly color: string;
  readonly points: readonly CurvePoint[];
  readonly chances: readonly string[];
  /** 读数点的 y（贴线）。 */
  readonly dotYs: readonly number[];
  /** chip 的 y（同一索引上多线避让后的位置）。 */
  readonly chipYs: readonly number[];
}

export function ProbabilityChart({
  series,
  readings,
  scrubIndex,
  height = 180,
}: {
  series: readonly ProbabilitySeries[];
  /** 渲染期备好的读数文案表（索引空间 = 锚线采样点序号）。 */
  readings: ProbabilityScrubReadings;
  /** 当前命中的锚点索引；图例与图共用同一个（`NO_HIT` = 没在 scrub）。 */
  scrubIndex: SharedValue<number>;
  height?: number;
}) {
  const colors = useThemeColors();
  const gradientId = useId();
  const [width, setWidth] = useState(0);

  // onLayout 是事件回调（非渲染期），setState 安全；同值不写避免多余重渲。
  function onLayout(e: LayoutChangeEvent) {
    const next = e.nativeEvent.layout.width;
    if (next !== width) setWidth(next);
  }

  // 轴上界算一次给两处用（刻度与几何若各算一次，将来谁改了其中一处就会出现「线画到轴外」）。
  const axisMaxBn = probabilityAxisMax(series);
  const axisMax = axisMaxBn.toNumber();
  const ticks = probabilityAxisTicks(axisMaxBn);
  const extent = probabilityTimeExtent(series);
  const plotWidth = Math.max(0, width - AXIS_GUTTER);
  const box: ProbabilityPlotBox = {
    width: plotWidth,
    height: Math.max(0, height - PAD_TOP - PAD_BOTTOM),
    padTop: PAD_TOP,
  };
  const baselineY = probabilityToY(0, axisMax, box);
  const first = series[0];
  const canDraw = width > 0 && extent !== null && first !== undefined;

  const drawn = series.flatMap((line, index) => {
    if (extent === null) return [];
    const points = probabilityCurvePoints(
      line.points.map((point) => ({ t: point.t, probability: point.probability.toNumber() })),
      extent,
      axisMax,
      box,
    );
    const reading = readings.lines[index];
    if (points.length === 0 || reading === undefined) return [];
    return [{ line, points, reading, index }];
  });
  // 🔴 锚线恒是 `series[0]`，与 `probabilityScrubReadings` 的索引空间同源：若它没采样点（读数表为空），
  // 这里也拿不到锚点 ⇒ 命中测试恒 `NO_HIT`、整套读数不出现。换成「第一条画得出来的线」会让
  // 十字线走 A 线的 x、读数却全是 B 线索引空间的空值。
  const anchor = drawn.find((entry) => entry.index === 0);
  const anchorPoints = anchor?.points ?? [];
  const dotYs = drawn.map((entry) =>
    entry.reading.probabilities.map((probability) => probabilityToY(probability, axisMax, box)),
  );
  const chipYs = stackReadoutYByAnchor(dotYs, anchorPoints.length, CHIP_MIN_GAP, {
    top: PAD_TOP + CHIP_HALF_HEIGHT,
    bottom: PAD_TOP + box.height - CHIP_HALF_HEIGHT,
  });
  const lines: readonly PlottedLine[] = drawn.map((entry, index) => ({
    tokenId: entry.line.tokenId,
    label: entry.line.label,
    color: outcomeColor(entry.line.colorIndex),
    points: entry.points,
    chances: entry.reading.chances,
    dotYs: dotYs[index] ?? [],
    chipYs: chipYs[index] ?? [],
  }));
  const track: ScrubTrack = { index: scrubIndex, points: anchorPoints };
  const pan = useChartScrubGesture({ index: scrubIndex, points: anchorPoints, plotWidth });

  return (
    <GestureDetector gesture={pan}>
      <View onLayout={onLayout} style={{ height }} testID="prediction-probability-chart">
        {canDraw ? (
          <Svg width={width} height={height}>
            <Defs>
              <LinearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor={outcomeColor(first.colorIndex)} stopOpacity={0.18} />
                <Stop offset="1" stopColor={outcomeColor(first.colorIndex)} stopOpacity={0} />
              </LinearGradient>
            </Defs>
            {ticks.map((tick) => {
              const y = probabilityToY(tick.toNumber(), axisMax, box);
              return (
                <Line
                  key={tick.toString()}
                  x1={0}
                  y1={y}
                  x2={plotWidth}
                  y2={y}
                  stroke={colors.hair}
                  strokeWidth={1}
                  strokeDasharray="2 4"
                />
              );
            })}
            {lines.map((line) => {
              const last = line.points[line.points.length - 1];
              return (
                <Fragment key={line.tokenId}>
                  {/* 单线才铺渐变面：多线叠面会互相糊住，官方也只在单线时填充。 */}
                  {lines.length === 1 ? (
                    <Path
                      d={pointsToAreaPath(line.points, baselineY)}
                      fill={`url(#${gradientId})`}
                    />
                  ) : null}
                  <Path
                    d={pointsToLinePath(line.points)}
                    fill="none"
                    stroke={line.color}
                    strokeWidth={2}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  {last === undefined ? null : (
                    <Circle cx={last.x} cy={last.y} r={3.2} fill={line.color} />
                  )}
                </Fragment>
              );
            })}
            <ScrubCrosshair
              track={track}
              top={PAD_TOP}
              bottom={PAD_TOP + box.height}
              color={colors.text3}
            />
            {lines.map((line) => (
              <ScrubDot
                key={line.tokenId}
                track={track}
                ys={line.dotYs}
                r={3.6}
                color={line.color}
              />
            ))}
          </Svg>
        ) : null}
        {/* 刻度文字用 RN Text 而不是 SVG <Text>：字体/主题色跟着 className 走，免第二套排版。 */}
        {canDraw ? (
          <View className="absolute bottom-0 right-0 top-0" style={{ width: AXIS_GUTTER }}>
            {ticks.map((tick) => (
              <Text
                key={tick.toString()}
                className="absolute right-0 text-caption tabular-nums text-text-3"
                style={{ top: probabilityToY(tick.toNumber(), axisMax, box) - 6 }}
              >
                {`${withThousands(formatRatioPercent(tick, 0))}%`}
              </Text>
            ))}
          </View>
        ) : null}
        {canDraw ? (
          <>
            <ScrubTimestamp
              track={track}
              timestamps={readings.timestamps}
              plotWidth={plotWidth}
              className="w-[132px] text-center text-caption tabular-nums text-text-3"
            />
            {lines.map((line) => (
              <ScrubChip
                key={line.tokenId}
                track={track}
                ys={line.chipYs}
                label={line.label}
                chances={line.chances}
                color={line.color}
                plotWidth={plotWidth}
              />
            ))}
          </>
        ) : null}
      </View>
    </GestureDetector>
  );
}
