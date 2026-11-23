// LineTabs 指示条动画 + scrollable 自动滚选的接线层（SIGLA-601，横滑接线见 SIGLA-604）。
// 只做两件事：把 onLayout 量到的布局表喂给 lineTabsMath，再把结论同步到两个外部系统——
// UI 线程的 shared value（指示条）与 ScrollView 的命令式 scrollTo（视口）。几何判断全在纯函数里。
//
// 指示条位移只有**一个** shared value：分数 tab 位（`position`）。没接 pager 时本 hook 自己
// withTiming 推它；接了 pager（SwipeTabs）时改由 `onPageScroll` 每帧喂，指示条自然跟手。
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

import { motionDurations } from "../../foundation/motionTokens";
import {
  contentExtent,
  indicatorAtPosition,
  indicatorMetrics,
  orderedMetrics,
  sameOrderedMetrics,
  scrollOffsetToReveal,
  type LineTabMetrics,
} from "./lineTabsMath";

/** 指示条平移时长：够看出是「移过去」，又不拖慢连点切 tab。 */
const INDICATOR_TIMING = { duration: motionDurations.indicator };

/**
 * @param optionKeys 当前这批 option 的值，按渲染顺序；用于把布局表里已消失 option 的旧测量排除在外。
 * @param scrollRef `scrollable` 时挂在 ScrollView 上的 ref；由调用方持有（ref 若从 hook 返回，
 *   返回对象会被 React Compiler 整体判成 ref 值，取它的任何字段都算「渲染期读 ref」）。
 * @param externalPosition 外部（pager）驱动的分数 tab 位。给了就由它接管指示条位移，本 hook 不再
 *   自己推——两头写同一个 value 会在点击切换时打架（pager 的动画与 withTiming 互相覆盖）。
 * @param contentInset scrollable 时滚动内容左右各留的边距（pt）。布局表的 x 量自边距内侧那一行，
 *   自动滚选要补回这段才能把端点档滚到位。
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
  /** 当前滚动位置；只用于「要不要滚」判断，走 ref 免得每帧 onScroll 触发重渲染。 */
  const scrollOffset = useRef(0);
  /** 首帧直接就位，不做动画，避免指示条从 0 号 tab 扫一道过去。 */
  const hasSettled = useRef(false);

  const ownPosition = useSharedValue(0);
  const position = externalPosition ?? ownPosition;
  /** 布局表的 UI 线程副本——指示条每帧要按分数位插值，读不到 React state。 */
  const metricsList = useSharedValue<readonly (LineTabMetrics | null)[]>([]);
  const indicatorStyle = useAnimatedStyle(() => {
    const metrics = indicatorAtPosition(metricsList.value, position.value);
    if (metrics === null) return { opacity: 0, width: 0, transform: [{ translateX: 0 }] };
    return { opacity: 1, width: metrics.width, transform: [{ translateX: metrics.x }] };
  });

  const ordered = orderedMetrics(layouts, optionKeys);
  const published = useRef<readonly (LineTabMetrics | null)[]>([]);
  // 布局表进 UI 线程。`ordered` 每次渲染都是新数组（options 也是调用点的字面量），deps 挡不住空转，
  // 故按值比对再写——省掉的是每帧跨线程的 shared value 写入，不是这个 effect 本身。
  useEffect(() => {
    if (sameOrderedMetrics(published.current, ordered)) return;
    published.current = ordered;
    metricsList.set(ordered);
  }, [metricsList, ordered]);

  const selectedIndex = optionKeys.indexOf(value);
  useEffect(() => {
    if (externalPosition !== undefined) return; // pager 在场：位移归它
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
