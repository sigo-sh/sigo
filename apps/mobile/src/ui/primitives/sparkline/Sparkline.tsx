// 行内迷你走势：直线描边 + 淡渐变填充，固定宽（行内小尺寸，不走 onLayout）。
// 几何复用 areaCurveMath。
import { useId } from "react";
import Svg, { Defs, LinearGradient, Path, Polyline, Stop } from "react-native-svg";

import {
  areaCurvePoints,
  pointsToAreaPath,
  pointsToPolyline,
} from "../area-curve/areaCurveMath.ts";

interface SparklineProps {
  /** 图表数值序列。 */
  readonly values: readonly number[];
  /** 描边 + 渐变色。 */
  readonly color: string;
  readonly width: number;
  readonly height: number;
}

export function Sparkline({ values, color, width, height }: SparklineProps) {
  const gradientId = useId();
  const points = areaCurvePoints(values, width, height);
  if (points.length === 0) return null;

  return (
    <Svg width={width} height={height}>
      <Defs>
        <LinearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={color} stopOpacity={0.18} />
          <Stop offset="1" stopColor={color} stopOpacity={0} />
        </LinearGradient>
      </Defs>
      <Path d={pointsToAreaPath(points, height)} fill={`url(#${gradientId})`} />
      <Polyline
        points={pointsToPolyline(points)}
        fill="none"
        stroke={color}
        strokeWidth={1.5}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </Svg>
  );
}
