// 同级面板型 tab 的横滑壳：LineTabs 作头、react-native-pager-view 作身，内容自撑高。
// 高度分两层不能合并：外层裁剪窗跟手变高，里层 pager 盒在整段横滑期间恒高；
// pager frame 一变会打断 iOS 正在进行的拖拽，导致横滑完全不切页。
import { useRef, useState, type ReactNode } from "react";
import { View, type LayoutChangeEvent } from "react-native";
import type PagerView from "react-native-pager-view";
import Animated, { useAnimatedStyle, useSharedValue } from "react-native-reanimated";

import { AnimatedPagerView } from "../../infra/swipe-pager/animatedPagerView.ts";
import {
  isPageMounted,
  pageHeightAtPosition,
  pagerBoxHeight,
} from "../../infra/swipe-pager/tabPagerMath.ts";
import { useSwipeTabsPager } from "../../infra/swipe-pager/useSwipeTabsPager.ts";
import { LineTabs, type LineTabSize } from "../../primitives/line-tabs/LineTabs.tsx";

const PAGER_STYLE = { flex: 1 } as const;
const CLIP_STYLE = { overflow: "hidden" } as const;

export interface SwipeTabSpec<Value extends string> {
  readonly value: Value;
  readonly label: string;
  /** 选中本 tab 时贴在 tab 行右端的附属控件。 */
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
  readonly tabsClassName?: string;
}) {
  const pagerRef = useRef<PagerView>(null);
  const { position, selectedIndex, onPageScroll, onPageSelected } = useSwipeTabsPager(
    tabs.map((tab) => tab.value),
    value,
    onChange,
    pagerRef,
  );
  const [initialPage] = useState(selectedIndex);
  const heights = useSharedValue<readonly number[]>([]);
  const measured = useRef<readonly number[]>([]);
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
      <View className={tabsClassName ?? ""}>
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
      <Animated.View style={[CLIP_STYLE, heightStyle]}>
        <View style={{ height: boxHeight }}>
          <AnimatedPagerView
            ref={pagerRef}
            style={PAGER_STYLE}
            initialPage={initialPage}
            {...(onPageScroll === undefined ? {} : { onPageScroll })}
            onPageSelected={onPageSelected}
            testID={testID === undefined ? undefined : `${testID}-pager`}
          >
            {tabs.map((tab, index) => (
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
