// Sparkline（mobile-earn-tab）—— 行内迷你走势（vault 列表行 / featured 卡）。
// 直线描边 + 淡渐变填充，固定宽（行内小尺寸，不走 onLayout）。几何复用 areaCurveMath（与 AreaCurve 同一套，
// mobile-portfolio + mobile-earn 收敛后唯一图表几何，ADR-0040）。镜像 charts.jsx Sparkline（渐变 0.18→0）。
import { useId } from "react";
import Svg, { Defs, LinearGradient, Path, Polyline, Stop } from "react-native-svg";

import { areaCurvePoints, pointsToAreaPath, pointsToPolyline } from "../area-curve/areaCurveMath";

interface SparklineProps {
  /** 图表数值序列（如 snapshot 的 number 数组）。 */
  values: readonly number[];
  /** 描边 + 渐变色（调用方按涨跌传 up/down 色）。 */
  color: string;
  width: number;
  height: number;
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
