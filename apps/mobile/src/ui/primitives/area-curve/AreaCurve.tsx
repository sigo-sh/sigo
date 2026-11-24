// 面积曲线：折线 + 渐变填充。几何换算全在 React-free 的 areaCurveMath；本组件只接线
// onLayout 测宽 + 渲 SVG。颜色由调用方按语义传入（如正负趋势）。
import { useId, useState } from "react";
import { View, type LayoutChangeEvent } from "react-native";
import Svg, { Defs, LinearGradient, Path, Polyline, Stop } from "react-native-svg";

import { areaCurvePoints, pointsToAreaPath, pointsToPolyline } from "./areaCurveMath.ts";

interface AreaCurveProps {
  /** 图表数值序列。 */
  readonly values: readonly number[];
  /** 描边 + 渐变色。 */
  readonly color: string;
  /** 曲线高度（px）。宽度由 onLayout 撑满父容器。默认 108。 */
  readonly height?: number;
}

export function AreaCurve({ values, color, height = 108 }: AreaCurveProps) {
  const [width, setWidth] = useState(0);
  const gradientId = useId();

  function onLayout(e: LayoutChangeEvent) {
    const next = e.nativeEvent.layout.width;
    if (next !== width) setWidth(next);
  }

  const points = areaCurvePoints(values, width, height);

  return (
    <View onLayout={onLayout} style={{ height }}>
      {width > 0 && points.length > 0 && (
        <Svg width={width} height={height}>
          <Defs>
            <LinearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={color} stopOpacity={0.22} />
              <Stop offset="1" stopColor={color} stopOpacity={0} />
            </LinearGradient>
          </Defs>
          <Path d={pointsToAreaPath(points, height)} fill={`url(#${gradientId})`} />
          <Polyline
            points={pointsToPolyline(points)}
            fill="none"
            stroke={color}
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        </Svg>
      )}
    </View>
  );
}
