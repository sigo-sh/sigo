// 填满父容器的横滑页身：页内容自带虚拟化长列表、没有自然高度的那一类。
// 本组件不画 tab 头；调用方自己调 `useSwipeTabsPager`、拿 `position` 喂指示条，再把 binding 交给本组件。
import { useState, type ReactNode, type RefObject } from "react";
import { View } from "react-native";
import type PagerView from "react-native-pager-view";

import { AnimatedPagerView } from "./animatedPagerView.ts";
import { isPageMounted } from "./tabPagerMath.ts";
import type { SwipeTabsPagerBinding } from "./useSwipeTabsPager.ts";

const PAGER_STYLE = { flex: 1 } as const;
const PAGE_STYLE = { flex: 1 } as const;

export function SwipePager<Value extends string>({
  values,
  binding,
  pagerRef,
  renderPage,
  testID,
}: {
  readonly values: readonly Value[];
  readonly binding: SwipeTabsPagerBinding;
  readonly pagerRef: RefObject<PagerView | null>;
  readonly renderPage: (value: Value) => ReactNode;
  readonly testID?: string;
}) {
  const { selectedIndex, onPageScroll, onPageSelected } = binding;
  // `initialPage` 只在首帧生效，之后的切换走 `setPage`；重挂时落回当时选中页。
  const [initialPage] = useState(selectedIndex);
  return (
    <AnimatedPagerView
      ref={pagerRef}
      style={PAGER_STYLE}
      initialPage={initialPage}
      {...(onPageScroll === undefined ? {} : { onPageScroll })}
      onPageSelected={onPageSelected}
      {...(testID === undefined ? {} : { testID: `${testID}-pager` })}
    >
      {values.map((value, index) => (
        <View key={value} collapsable={false}>
          {isPageMounted(index, selectedIndex) ? (
            <View
              style={PAGE_STYLE}
              testID={testID === undefined ? undefined : `${testID}-page-${value}`}
              accessibilityElementsHidden={index !== selectedIndex}
              importantForAccessibility={index === selectedIndex ? "auto" : "no-hide-descendants"}
            >
              {renderPage(value)}
            </View>
          ) : null}
        </View>
      ))}
    </AnimatedPagerView>
  );
}
