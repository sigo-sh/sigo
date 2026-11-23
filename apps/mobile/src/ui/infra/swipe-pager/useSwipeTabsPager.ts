// `react-native-pager-view` 的接线层（SIGLA-604 从 `SwipeTabs` 抽出，供两种版式共用）。
//
// 两种版式（内容自撑高的 `SwipeTabs` / 填满父高的 `SwipePager`）只有布局不同，双向切换那套接线
// 逐字一样：点击 → `setPage`（pager 播动画）、横滑 → `onPageSelected` 回写 value，指示条读
// `onPageScroll` 喂出来的那一个分数 tab 位。`pagerIndex` 记着 pager 自己停在哪页，两向都先对齐它
// 再决定发不发命令，故不会互相回灌成环。
//
// ⚠️ `pagerRef` 由调用方持有、传进来，不从本 hook 返回——ref 若从 hook 返回，返回对象会被
// React Compiler 整体判成 ref 值，取它的任何字段都算「渲染期读 ref」（同 `useLineTabsIndicator`
// 对 `scrollRef` 的处理）。
//
// ⚠️ `initialPage` 也**不在这里**：本 hook 的生命周期可以比 pager 长（市场选择器进搜索态时整只 pager
// 卸载，hook 仍活着），冻在这里就会让重挂后的 pager 回到当年那一页。各 pager 组件自己
// `useState(binding.selectedIndex)` 取，才是「本 pager 挂载那一刻」的页。
import { useEffect, useRef, type RefObject } from "react";
import type PagerView from "react-native-pager-view";
import type {
  PagerViewOnPageScrollEventData,
  PagerViewOnPageSelectedEvent,
  PagerViewProps,
} from "react-native-pager-view";
import { useEvent, useSharedValue, type SharedValue } from "react-native-reanimated";

export interface SwipeTabsPagerBinding {
  /** 分数 tab 位（`page + offset`）：pager 每帧喂，指示条（与自撑高版式的高度插值）都读它。 */
  readonly position: SharedValue<number>;
  readonly selectedIndex: number;
  readonly onPageScroll: PagerViewProps["onPageScroll"];
  readonly onPageSelected: (event: PagerViewOnPageSelectedEvent) => void;
}

/**
 * @param values 各页的值，按渲染顺序。页数可以变（市场选择器按网络有无 Outcome 给 5 或 6 页）——
 *   选中页由 `values.indexOf(value)` 当场算，存的是值不是下标，故增删页不会错位。
 * @param pagerRef 挂在 `PagerView` 上的 ref；由调用方持有（理由见文件头）。
 */
export function useSwipeTabsPager<Value extends string>(
  values: readonly Value[],
  value: Value,
  onChange: (next: Value) => void,
  pagerRef: RefObject<PagerView | null>,
): SwipeTabsPagerBinding {
  const selectedIndex = Math.max(0, values.indexOf(value));
  /** pager 此刻停在哪页；点击与横滑两向都先对齐它，避免两边互相回灌成环。 */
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

  // 外部 value 变了（点击 tab、或上游 store 改的）→ 把 pager 挪过去；横滑自己造成的那次不重复发命令。
  //
  // 🔴 跳数 > 1 走无动画瞬切，不走 `setPage` 的原生横滑动画（SIGLA-838）：挂载窗口
  // （`isPageMounted`，仅 selectedIndex ± 1）在 `selectedIndex` 变的同一次渲染里就已经跟着新目标
  // 重新居中——原页与新页之间跨过的那几页从来就没有真实内容。相邻跳（|distance| === 1）时这个窗口
  // 天然覆盖起点与终点两页，动画滑得动；跳数一大，`setPage` 的原生滚动却要花约 200ms 连续扫过那些
  // 早已判定为「不在窗口内」的空壳页，实测（iOS simulator 逐帧回放）是一段纯色空白，不是渐进过渡。
  // 无动画瞬切与「挂载窗口只覆盖 ±1」这条设计前提保持一致，不必为了动画好看去反过来扩大挂载窗口
  // （那会让隔着老远点一下就多挂好几页真实内容、多发好几组账户活动读，正是 SIGLA-838 挂载策略要
  // 避免的事）。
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
    // reanimated 的 useEvent 交给 UI 线程的是**扁平**负载（没有 `nativeEvent` 包装），与 pager-view
    // 声明的 `DirectEventHandler` 签名对不上。这是 useEvent 的既定接法，类型在此断开一次；跨过去
    // 之后的字段名仍由 `PagerViewOnPageScrollEventData` 管着。
    onPageScroll: onPageScroll as unknown as PagerViewProps["onPageScroll"],
    onPageSelected,
  };
}
