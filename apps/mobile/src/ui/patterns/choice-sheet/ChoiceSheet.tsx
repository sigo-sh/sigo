// 单选下沉 sheet：一列选项 + 当前档打勾；不传 value 即动作列表（无选中态）。
// 本件只回调、不自关——关闭策略归容器（选择可能被业务不变量拒绝）。
import type { ReactNode } from "react";
import { Pressable, Text, useWindowDimensions, View } from "react-native";

import { useThemeColors } from "../../../platform/theme/useThemeColors.ts";
import { toneClass, type TextTone } from "../../foundation/toneClass.ts";
import { sheetBodyListMaxHeight } from "../../infra/sheet/nativeSheetMetrics.ts";
import { SheetScrollView } from "../../infra/sheet/SheetScrollView.tsx";
import { Icon } from "../../primitives/icon/Icon.tsx";
import { SheetHeader } from "../sheet-header/SheetHeader.tsx";

export interface ChoiceOption<T extends string> {
  readonly value: T;
  readonly label: string;
  readonly description?: string;
  /** 覆盖派生的 `${testID}-${value}`。 */
  readonly testID?: string;
  /** 语义色；`destructive` = 破坏性动作。 */
  readonly tone?: Extract<TextTone, "destructive">;
}

interface ChoiceSheetProps<T extends string> {
  readonly title: ReactNode;
  readonly options: ReadonlyArray<ChoiceOption<T>>;
  /** 当前档；不传即动作列表——行是 menuitem、无勾无选中态。 */
  readonly value?: T;
  readonly onSelect: (value: T) => void;
  readonly testID: string;
  readonly headerRight?: ReactNode;
  readonly footer?: ReactNode;
}

export function ChoiceSheet<T extends string>({
  title,
  options,
  value,
  onSelect,
  testID,
  headerRight,
  footer,
}: ChoiceSheetProps<T>) {
  const colors = useThemeColors();
  const { height } = useWindowDimensions();
  const listMaxHeight = sheetBodyListMaxHeight(height);
  const isActionList = value === undefined;

  return (
    <View testID={`${testID}-sheet`} accessibilityRole={isActionList ? "menu" : "radiogroup"}>
      <SheetHeader title={title} right={headerRight} />
      <SheetScrollView
        underHeader
        style={{ maxHeight: listMaxHeight }}
        contentContainerClassName="px-5"
      >
        {options.map((item) => {
          const selected = item.value === value;
          return (
            <Pressable
              key={item.value}
              testID={item.testID ?? `${testID}-${item.value}`}
              accessibilityRole={isActionList ? "menuitem" : "radio"}
              accessibilityState={isActionList ? undefined : { selected }}
              accessibilityLabel={item.label}
              accessibilityHint={item.description}
              onPress={() => onSelect(item.value)}
              className={
                item.description === undefined
                  ? "flex-row items-center justify-between gap-3 py-3.5"
                  : "flex-row items-start justify-between gap-3 py-3.5"
              }
            >
              <View className="flex-1">
                <Text
                  className={`text-title font-bold ${selected ? "text-fill-primary" : toneClass(item.tone)}`}
                >
                  {item.label}
                </Text>
                {item.description !== undefined && (
                  <Text className="mt-0.5 text-label font-normal leading-relaxed text-fg-subtle">
                    {item.description}
                  </Text>
                )}
              </View>
              {selected && <Icon name="checkmark" size={18} color={colors.fillPrimary} />}
            </Pressable>
          );
        })}
      </SheetScrollView>
      {footer !== undefined && (
        <Text className="px-5 pt-1.5 text-label font-normal leading-[18px] text-fg-subtle">
          {footer}
        </Text>
      )}
    </View>
  );
}
