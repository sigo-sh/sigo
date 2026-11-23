// 图表 scrub 手势（SIGLA-682 收敛自概率图 SIGLA-634 / 资金费图 SIGLA-635 的两份逐字同形实现）——
// 照 `usePercentSliderInteraction` 的范式：手势回调只在 UI 线程写 SharedValue，**scrub 路径上零
// `runOnJS`**（ADR-0120 决策 2）。命中索引一出，读数就只是「按索引取现成的表」，不需要回 JS 线程那一跳。
//
// 命中测试本身不在这里：它是 `chartScrubMath` 的 `hitTestPlotX`，本文件只负责把手势 x 喂进去。
// 一个 Gesture 实例不能挂两处，多序列图各挂一只、写同一个 `index` ⇒ 拖任一条，各条同读。
import { Gesture } from "react-native-gesture-handler";
import type { SharedValue } from "react-native-reanimated";

import { hitTestPlotX, NO_HIT, type ScrubPoint } from "./chartScrubMath";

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
  // 横向才激活、纵向直接失败：两张图的宿主都是竖向 `ScrollView`（竖着划必须还是滚页面），资金费图
  // 里层还叠着 `SwipeTabs` 的 `PagerView`（横滑切 tab）。实测（iPhone 17 simulator）：`activeOffsetX`
  // 激活后 RNGH 赢过 pager 的原生横滑，拖读数不会翻页；竖向拖则因 `failOffsetY` 让位，页面照滚。
  // 改这两个阈值要回设备上把这两条各验一遍。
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
