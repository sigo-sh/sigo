// `ChoiceSheet` 的测试替身（同 `pullRefreshTestUtils` 的定位）——消费它的容器测试只关心「哪档选中 /
// 点了谁 / 关没关」，不该把 SheetScrollView 与原生 sheet 那条渲染链再 mock 一遍；行本身的形态归
// `ChoiceSheet.test.tsx`。替身里的 `Pressable` 走调用方已 mock 的 react-native，故选中态照样被记录。
import { createElement } from "react";
import { Pressable, Text } from "react-native";

import type { ChoiceOption } from "./ChoiceSheet";

export function ChoiceSheetFake<T extends string>({
  options,
  value,
  onSelect,
  testID,
}: {
  readonly options: ReadonlyArray<ChoiceOption<T>>;
  readonly value: T;
  readonly onSelect: (value: T) => void;
  readonly testID: string;
}) {
  return createElement(
    "View" as never,
    { testID: `${testID}-sheet` },
    options.map((option) =>
      createElement(
        Pressable as never,
        {
          key: option.value,
          testID: option.testID ?? `${testID}-${option.value}`,
          accessibilityRole: "radio",
          accessibilityState: { selected: option.value === value },
          accessibilityLabel: option.label,
          accessibilityHint: option.description,
          onPress: () => onSelect(option.value),
        },
        createElement(Text as never, null, option.label),
      ),
    ),
  );
}
