// `react-native-pager-view` 的接线层：点击 → setPage、横滑 → onPageSelected 回写 value，
// 指示条与裁剪窗高度都只读 onPageScroll 喂出来的那一个分数 tab 位。
//
// pagerRef 由调用方持有；initialPage 也不在这里（hook 生命周期可比重挂的 pager 长）。
import { useEffect, useRef, type RefObject } from "react";
import type PagerView from "react-native-pager-view";
import type {
  PagerViewOnPageScrollEventData,
  PagerViewOnPageSelectedEvent,
  PagerViewProps,
} from "react-native-pager-view";
import { useEvent, useSharedValue, type SharedValue } from "react-native-reanimated";

export interface SwipeTabsPagerBinding {
  readonly position: SharedValue<number>;
  readonly selectedIndex: number;
  readonly onPageScroll: NonNullable<PagerViewProps["onPageScroll"]>;
  readonly onPageSelected: (event: PagerViewOnPageSelectedEvent) => void;
}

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
  // 跳数 > 1 走无动画瞬切：挂载窗口只覆盖 ±1，跨过的页本来就没有真实内容。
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
    onPageScroll: onPageScroll as unknown as NonNullable<PagerViewProps["onPageScroll"]>,
    onPageSelected,
  };
}
