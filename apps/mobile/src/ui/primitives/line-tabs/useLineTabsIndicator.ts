// LineTabs 指示条动画 + scrollable 自动滚选的接线层。只做两件事：把 onLayout 量到的布局表
// 喂给 lineTabsMath，再把结论同步到两个外部系统——UI 线程 shared value 与 ScrollView 的 scrollTo。
//
// 指示条位移只有一个 shared value：分数 tab 位。没接 pager 时本 hook 自己 withTiming 推它；
// 接了 pager（SwipeTabs）时改由 onPageScroll 每帧喂，指示条自然跟手。
import { useEffect, useRef, useState, type RefObject } from "react";
import type {
  LayoutChangeEvent,
  NativeScrollEvent,
  NativeSyntheticEvent,
  ScrollViewInstance,
} from "react-native";
import {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";

import { motionDurations } from "../../foundation/motionTokens.ts";
import {
  contentExtent,
  indicatorAtPosition,
  indicatorMetrics,
  orderedMetrics,
  sameOrderedMetrics,
  scrollOffsetToReveal,
  type LineTabMetrics,
} from "./lineTabsMath.ts";

const INDICATOR_TIMING = { duration: motionDurations.indicator };

/**
 * @param optionKeys 当前 option 值，按渲染顺序；用于排除已消失 option 的旧测量。
 * @param scrollRef `scrollable` 时挂在 ScrollView 上的 ref，由调用方持有。
 * @param externalPosition 外部 pager 驱动的分数 tab 位；给了就由它接管指示条位移。
 * @param contentInset scrollable 时滚动内容左右各留的边距（pt）。
 */
export function useLineTabsIndicator(
  optionKeys: readonly string[],
  value: string,
  scrollable: boolean,
  scrollRef: RefObject<ScrollViewInstance | null>,
  externalPosition?: SharedValue<number>,
  contentInset = 0,
) {
  const [layouts, setLayouts] = useState<Record<string, LineTabMetrics>>({});
  const [viewportWidth, setViewportWidth] = useState(0);
  const scrollOffset = useRef(0);
  const hasSettled = useRef(false);

  const ownPosition = useSharedValue(0);
  const position = externalPosition ?? ownPosition;
  const metricsList = useSharedValue<readonly (LineTabMetrics | null)[]>([]);
  const indicatorStyle = useAnimatedStyle(() => {
    const metrics = indicatorAtPosition(metricsList.value, position.value);
    if (metrics === null) return { opacity: 0, width: 0, transform: [{ translateX: 0 }] };
    return { opacity: 1, width: metrics.width, transform: [{ translateX: metrics.x }] };
  });

  const ordered = orderedMetrics(layouts, optionKeys);
  const published = useRef<readonly (LineTabMetrics | null)[]>([]);
  // 布局表进 UI 线程。ordered 每次渲染都是新数组，按值比对再写，避免每帧跨线程写入。
  useEffect(() => {
    if (sameOrderedMetrics(published.current, ordered)) return;
    published.current = ordered;
    metricsList.set(ordered);
  }, [metricsList, ordered]);

  const selectedIndex = optionKeys.indexOf(value);
  useEffect(() => {
    if (externalPosition !== undefined) return;
    if (selectedIndex < 0) return;
    const instant = !hasSettled.current;
    hasSettled.current = true;
    position.set(instant ? selectedIndex : withTiming(selectedIndex, INDICATOR_TIMING));
  }, [externalPosition, position, selectedIndex]);

  const metrics = indicatorMetrics(layouts, value);
  const metricX = metrics?.x ?? null;
  const metricWidth = metrics?.width ?? null;
  const extent = contentExtent(layouts, optionKeys);

  useEffect(() => {
    if (!scrollable || metricX === null || metricWidth === null) return;
    const target = scrollOffsetToReveal(
      { x: metricX + contentInset, width: metricWidth },
      { viewportWidth, contentWidth: extent + 2 * contentInset, offset: scrollOffset.current },
    );
    if (target === null) return;
    scrollOffset.current = target;
    scrollRef.current?.scrollTo({ x: target, animated: true });
  }, [scrollable, metricX, metricWidth, viewportWidth, extent, contentInset, scrollRef]);

  const onTriggerLayout = (optionKey: string, event: LayoutChangeEvent) => {
    const { x, width } = event.nativeEvent.layout;
    setLayouts((previous) => {
      const measured = previous[optionKey];
      if (measured !== undefined && measured.x === x && measured.width === width) return previous;
      return { ...previous, [optionKey]: { x, width } };
    });
  };

  const onViewportLayout = (event: LayoutChangeEvent) =>
    setViewportWidth(event.nativeEvent.layout.width);

  const onScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    scrollOffset.current = event.nativeEvent.contentOffset.x;
  };

  return { indicatorStyle, onScroll, onTriggerLayout, onViewportLayout };
}
