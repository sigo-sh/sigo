// `SkeletonList` 的测试替身（同 `choiceSheetTestFake` 的定位）——真件经 `Skeleton` 走 Reanimated CSS animation，
// 屏测试多半没替身 reanimated；屏只关心「出没出骨架 / 进度条名 / 每槽画了什么」，脉冲归 `SkeletonList.test.tsx`。
// 外壳与 a11y 属性同真件；槽位容器画成 `SkeletonBlocks` 宿主元素（带 className），同形色块画成带 className
// 的 `Skeleton` 宿主元素，结构化行照调 `renderItem`——行距、色块档位的回归在屏测试里照样看得见。
import { createElement, Fragment, type ReactNode } from "react";
import { View } from "react-native";

import type { SkeletonSlot } from "./SkeletonList";

export function SkeletonListFake({
  count,
  accessibilityLabel,
  testID,
  className,
  header,
  itemClassName,
  renderItem,
}: {
  readonly count: number;
  readonly accessibilityLabel: string;
  readonly testID?: string;
  readonly className?: string;
  readonly header?: ReactNode;
  readonly itemClassName?: string;
  readonly renderItem?: (slot: SkeletonSlot) => unknown;
}) {
  return createElement(
    View,
    {
      testID,
      accessibilityRole: "progressbar",
      accessibilityLabel,
      accessibilityLiveRegion: "polite",
    },
    createElement(
      "SkeletonBlocks" as never,
      { className },
      header,
      Array.from({ length: count }, (_unused, index) =>
        createElement(
          Fragment,
          { key: `slot-${index}` },
          renderItem === undefined
            ? createElement("Skeleton" as never, { className: itemClassName })
            : (renderItem({ index, first: index === 0 }) as never),
        ),
      ),
    ),
  );
}
