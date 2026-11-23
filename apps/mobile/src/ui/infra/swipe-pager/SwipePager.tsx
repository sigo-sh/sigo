// 填满父容器的横滑页身（SIGLA-604 的第二种版式）—— 页内容自带虚拟化长列表、没有自然高度的那一类。
//
// 与 `SwipeTabs` 的分工：那边页高由页内容量出来、外层跟着长高变矮（裁剪窗 + 恒高盒两层，SIGLA-686）；
// 这边父容器给死高度，pager 直接 `flex:1` 撑满，**没有高度插值、也就没有 SIGLA-686 那个坑**——
// pager 的 frame 从头到尾不动。两种版式共用 `useSwipeTabsPager` 的接线。
//
// 本组件**不画 tab 头**：消费点的头部往往不止一行 tab（All markets 页在 tab 行和列表之间还夹着子类 chips
// 与排序表头），塞不进一个壳里。调用方自己调 `useSwipeTabsPager`、拿 `position` 喂自己的指示条
// （`useLineTabsIndicator` 收这个值），再把 binding 交给本组件。
//
// ⚠️ 装在原生 bottom sheet（`<Sheet size="large">`）里时：页内列表用 `SheetFlashList`，只让当前页登记为
// 原生 scrollable（`sheetScrollable`），下拉关闭交接给眼前那条列表；横滑与 sheet 下拉的手势协作归原生（SIGLA-1910；原调用点选币 sheet 已随 SIGLA-2083 改为统一搜索）。
import { useState, type ReactNode, type RefObject } from "react";
import { View } from "react-native";
import type PagerView from "react-native-pager-view";

import { AnimatedPagerView } from "./animatedPagerView";
import { isPageMounted } from "./tabPagerMath";
import type { SwipeTabsPagerBinding } from "./useSwipeTabsPager";

/** pager 撑满父容器；父容器的高度由消费点给死（sheet body 是 `flex-1`）。 */
const PAGER_STYLE = { flex: 1 } as const;

/** 页内容撑满页壳。pager 会把页壳自己改写成 `absoluteFill`（有确定高），故这里的 `flex:1` 生效。 */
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
  // 本 pager 挂载那一刻的页（`initialPage` 只在首帧生效，之后的切换走 `setPage`）。搜索态会把整只
  // pager 卸掉，重挂时要落回**当时**的选中页——故这一手在组件里做，不在生命周期更长的 hook 里。
  const [initialPage] = useState(selectedIndex);
  return (
    <AnimatedPagerView
      ref={pagerRef}
      style={PAGER_STYLE}
      initialPage={initialPage}
      onPageScroll={onPageScroll}
      onPageSelected={onPageSelected}
      testID={testID === undefined ? undefined : `${testID}-pager`}
    >
      {values.map((value, index) => (
        // 每页一只 View 且带 key 是 pager 的硬约定；范围外的页只留空壳不挂内容（`isPageMounted`），
        // 邻页始终在场，故滑到一半露出来的那页不会是空的。
        //
        <View key={value} collapsable={false}>
          {isPageMounted(index, selectedIndex) ? (
            // 🔒 邻页在场 ⇒ 同一刻树里有三页，内容往往重叠（同一个市场在 All 与 Crypto 两页都有）。
            // 非选中页必须整棵退出 a11y 树，否则读屏把同一行念三遍，agent-device / Maestro 也会因
            // 同名 testID 撞见多个命中而选不准。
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
