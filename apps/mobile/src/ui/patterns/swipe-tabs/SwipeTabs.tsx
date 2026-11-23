// 同级面板型 tab 的横滑壳（SIGLA-604）—— LineTabs 作头、react-native-pager-view 作身。
//
// 版式一：**内容自撑高**（持仓/挂单、余额/挂单、Chart 底栏这类并列面板）。页高由页内容量出来，
// 整块 UI 跟着当前页长高变矮。要「填满父容器、页内自带虚拟化长列表」的那一种走同目录的
// `SwipePager`——两者共用 `useSwipeTabsPager` 的接线，只有布局不同。
//
// ⚠️ 原注释写「市场类型、列表筛选器那种切整屏语义的 tab 不进来」——那条限制针对的是**本版式**：
// 虚拟化列表没有自然高度，喂不出这里要的实测页高。改用 `SwipePager` 即可（市场选择器已在用，
// 装进 sheet 的约定见 `SwipePager` 头注）。
//
// 两向切换共用一条位移，接线全在 `useSwipeTabsPager`：点击 → `setPage`（pager 播动画）、
// 横滑 → `onPageSelected` 回写 value，指示条与裁剪窗高度都只读 `onPageScroll` 喂出来的那一个
// 分数 tab 位（LineTabs 的 `position`）。
//
// 🔒 高度分两层且**不能合并**（SIGLA-686，来龙去脉与实测见 `ui/infra/swipe-pager/AGENTS.md` 同名条目）：
// 外层裁剪窗跟手变高，里层 pager 盒在整段横滑期间恒高。pager 的 frame 一变，iOS 侧那只 SwiftUI
// `TabView` 托的 `UICollectionView` 就被重新布局、正在进行的拖拽当场被掐掉——把插值高直接挂回
// pager 就是「横滑完全不切页」。
import { useRef, useState, type ReactNode } from "react";
import { View, type LayoutChangeEvent } from "react-native";
import type PagerView from "react-native-pager-view";
import Animated, { useAnimatedStyle, useSharedValue } from "react-native-reanimated";

import { AnimatedPagerView } from "../../infra/swipe-pager/animatedPagerView";
import {
  isPageMounted,
  pageHeightAtPosition,
  pagerBoxHeight,
} from "../../infra/swipe-pager/tabPagerMath";
import { useSwipeTabsPager } from "../../infra/swipe-pager/useSwipeTabsPager";
import { LineTabs, type LineTabSize } from "../../primitives/line-tabs/LineTabs";

/** pager 撑满外面那只恒高的盒（pager 自身不会被内容撑开）。 */
const PAGER_STYLE = { flex: 1 } as const;

/** 裁剪窗：盒里高出当前页的那截由它挡住，故它才是这块 UI 对外的可见高度。 */
const CLIP_STYLE = { overflow: "hidden" } as const;

export interface SwipeTabSpec<Value extends string> {
  readonly value: Value;
  readonly label: string;
  /** 选中本 tab 时贴在 tab 行右端的附属控件（如档位聚合 chip、Cancel all）。 */
  readonly right?: ReactNode;
  readonly render: () => ReactNode;
}

export function SwipeTabs<Value extends string>({
  tabs,
  value,
  onChange,
  size,
  showBorder,
  testID,
  tabsClassName,
}: {
  readonly tabs: readonly SwipeTabSpec<Value>[];
  readonly value: Value;
  readonly onChange: (value: Value) => void;
  readonly size?: LineTabSize;
  readonly showBorder?: boolean;
  readonly testID?: string;
  /** tab 行与面板之间的间距（各调用点照稿不同，故留给调用方给）。 */
  readonly tabsClassName?: string;
}) {
  const pagerRef = useRef<PagerView>(null);
  const { position, selectedIndex, onPageScroll, onPageSelected } = useSwipeTabsPager(
    tabs.map((tab) => tab.value),
    value,
    onChange,
    pagerRef,
  );
  /** 挂载那一刻的选中页（`initialPage` 只在首帧生效，之后的切换走 `setPage`）。 */
  const [initialPage] = useState(selectedIndex);
  /** 各页实测高的 UI 线程副本；裁剪窗读它，走 shared value 是为了不经 React 每帧更新。 */
  const heights = useSharedValue<readonly number[]>([]);
  const measured = useRef<readonly number[]>([]);
  /**
   * pager 盒的高度。只能是 JS 侧的普通布局值——它必须在整段横滑期间一动不动，走动画高度就等于
   * 每帧重排 pager，拖拽会被掐断（SIGLA-686）。故这里用 state：**只有最高那页的实测高变了才
   * 重渲染**，页内容自己跳动（价格刷新 / 行数不变）不会碰它。
   */
  const [boxHeight, setBoxHeight] = useState(() => pagerBoxHeight([]));

  const heightStyle = useAnimatedStyle(() => ({
    height: pageHeightAtPosition(heights.value, position.value),
  }));

  const onPageLayout = (index: number, event: LayoutChangeEvent) => {
    const { height } = event.nativeEvent.layout;
    if (measured.current[index] === height) return;
    measured.current = tabs.map((_, at) => (at === index ? height : (measured.current[at] ?? 0)));
    heights.set(measured.current);
    setBoxHeight(pagerBoxHeight(measured.current));
  };

  return (
    <View>
      <View className={tabsClassName}>
        <LineTabs
          options={tabs.map((tab) => ({ value: tab.value, label: tab.label }))}
          value={value}
          onChange={onChange}
          position={position}
          size={size}
          showBorder={showBorder}
          testID={testID}
          right={tabs[selectedIndex]?.right}
        />
      </View>
      {/* 裁剪窗（跟手变高）套 pager 盒（恒高）——见文件头，两层合并回一层就是横滑不切页。 */}
      <Animated.View style={[CLIP_STYLE, heightStyle]}>
        <View style={{ height: boxHeight }}>
          <AnimatedPagerView
            ref={pagerRef}
            style={PAGER_STYLE}
            initialPage={initialPage}
            onPageScroll={onPageScroll}
            onPageSelected={onPageSelected}
            testID={testID === undefined ? undefined : `${testID}-pager`}
          >
            {tabs.map((tab, index) => (
              // 每页一只 View 且带 key 是 pager 的硬约定；内容再包一层是为了量到它**自己**的高度
              // （页壳会被 pager 拉成 pager 的高，量它等于量了个循环）。
              <View key={tab.value} collapsable={false}>
                {isPageMounted(index, selectedIndex) ? (
                  <View
                    testID={testID === undefined ? undefined : `${testID}-page-${tab.value}`}
                    onLayout={(event) => onPageLayout(index, event)}
                  >
                    {tab.render()}
                  </View>
                ) : null}
              </View>
            ))}
          </AnimatedPagerView>
        </View>
      </Animated.View>
    </View>
  );
}
