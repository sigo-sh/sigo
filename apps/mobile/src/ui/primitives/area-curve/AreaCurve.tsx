// 自建原语 · 面积曲线（mobile-portfolio）—— 对照 mockup `charts.jsx` AreaCurve：折线 + 渐变填充。
// 几何换算全在 React-free 的 areaCurveMath（可单测）；本组件只接线 onLayout 测宽 + 渲 SVG。
// 颜色由调用方按今日盈亏正负传入（绿/红）。无现成图表原语故自建，无第三方图表库。
import { useId, useState } from "react";
import { View, type LayoutChangeEvent } from "react-native";
import Svg, { Defs, LinearGradient, Path, Polyline, Stop } from "react-native-svg";

import { areaCurvePoints, pointsToAreaPath, pointsToPolyline } from "./areaCurveMath";

interface AreaCurveProps {
  /** 图表数值序列（如权益曲线 accountValueHistory 的 value 数组）。 */
  values: readonly number[];
  /** 描边 + 渐变色（调用方按盈亏正负传 up/down 色）。 */
  color: string;
  /** 曲线高度（px）。宽度由 onLayout 撑满父容器。默认 108，对齐设计稿。 */
  height?: number;
}

export function AreaCurve({ values, color, height = 108 }: AreaCurveProps) {
  const [width, setWidth] = useState(0);
  const gradientId = useId();

  // onLayout 是事件回调（非渲染期），setState 安全；同值不写避免多余重渲。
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
