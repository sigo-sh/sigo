// 图表 scrub 手势：手势回调只在 UI 线程写 SharedValue，scrub 路径零 `runOnJS`。
// 命中测试本身在 chartScrubMath 的 hitTestPlotX，本文件只负责把手势 x 喂进去。
import { Gesture } from "react-native-gesture-handler";
import type { SharedValue } from "react-native-reanimated";

import { hitTestPlotX, NO_HIT, type ScrubPoint } from "./chartScrubMath.ts";

export function useChartScrubGesture({
  index,
  points,
  plotWidth,
}: {
  /** 写入命中索引的 SharedValue（图与读数共用同一个）。 */
  readonly index: SharedValue<number>;
  /** 锚线的像素点集——十字线吸附到它的采样点上。 */
  readonly points: readonly ScrubPoint[];
  readonly plotWidth: number;
}): ReturnType<typeof Gesture.Pan> {
  return Gesture.Pan()
    .activeOffsetX([-8, 8])
    .failOffsetY([-12, 12])
    .onStart((event) => {
      index.value = hitTestPlotX(points, { width: plotWidth }, event.x);
    })
    .onUpdate((event) => {
      index.value = hitTestPlotX(points, { width: plotWidth }, event.x);
    })
    .onFinalize(() => {
      index.value = NO_HIT;
    });
}
