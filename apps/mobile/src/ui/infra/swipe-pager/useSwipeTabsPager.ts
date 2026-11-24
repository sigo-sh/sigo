// `react-native-pager-view` 的接线层：点击 → setPage（pager 播动画）、横滑 → onPageSelected
// 回写 value，指示条读 onPageScroll 喂出来的分数 tab 位。pagerIndex 记着 pager 自己停在哪页，
// 两向都先对齐它再决定发不发命令，故不会互相回灌成环。
import { useEffect, useRef, type RefObject } from "react";
import type PagerView from "react-native-pager-view";
import type {
  PagerViewOnPageScrollEventData,
  PagerViewOnPageSelectedEvent,
  PagerViewProps,
} from "react-native-pager-view";
import { useEvent, useSharedValue, type SharedValue } from "react-native-reanimated";

export interface SwipeTabsPagerBinding {
  /** 分数 tab 位（`page + offset`）：pager 每帧喂。 */
  readonly position: SharedValue<number>;
  readonly selectedIndex: number;
  readonly onPageScroll: PagerViewProps["onPageScroll"];
  readonly onPageSelected: (event: PagerViewOnPageSelectedEvent) => void;
}

/**
 * @param values 各页的值，按渲染顺序；选中页由 `values.indexOf(value)` 当场算，存值不存下标。
 * @param pagerRef 挂在 `PagerView` 上的 ref；由调用方持有（ref 从 hook 返回会被 React Compiler 判成 ref 值）。
 */
export function useSwipeTabsPager<Value extends string>(
  values: readonly Value[],
  value: Value,
  onChange: (next: Value) => void,
  pagerRef: RefObject<PagerView | null>,
): SwipeTabsPagerBinding {
  const selectedIndex = Math.max(0, values.indexOf(value));
  const pagerIndex = useRef(selectedIndex);
  const position = useSharedValue(selectedIndex);

  const onPageScroll = useEvent<PagerViewOnPageScrollEventData>(
    (event) => {
      "worklet";
      if (!event.eventName.endsWith("onPageScroll")) return;
      position.set(event.position + event.offset);
    },
    ["onPageScroll"],
  );

  // 外部 value 变了 → 把 pager 挪过去；横滑自己造成的那次不重复发命令。
  // 跳数 > 1 走无动画瞬切：挂载窗口只覆盖 ±1，跨页动画会扫过一串空壳。
  useEffect(() => {
    if (pagerIndex.current === selectedIndex) return;
    const distance = Math.abs(selectedIndex - pagerIndex.current);
    pagerIndex.current = selectedIndex;
    if (distance > 1) {
      pagerRef.current?.setPageWithoutAnimation(selectedIndex);
    } else {
      pagerRef.current?.setPage(selectedIndex);
    }
  }, [pagerRef, selectedIndex]);

  const onPageSelected = (event: PagerViewOnPageSelectedEvent) => {
    const index = event.nativeEvent.position;
    pagerIndex.current = index;
    const selected = values[index];
    if (selected !== undefined && selected !== value) onChange(selected);
  };

  return {
    position,
    selectedIndex,
    // reanimated 的 useEvent 交给 UI 线程的是扁平负载（没有 nativeEvent 包装），
    // 与 pager-view 的 DirectEventHandler 签名对不上；跨过去之后字段名仍由 pager-view 类型管着。
    onPageScroll: onPageScroll as unknown as PagerViewProps["onPageScroll"],
    onPageSelected,
  };
}
