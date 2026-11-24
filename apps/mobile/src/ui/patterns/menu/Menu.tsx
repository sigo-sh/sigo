// pull-down 菜单（Android / 非 iOS 退化）：点触发件开 ChoiceSheet，选中即关，
// onSelect 在原生关闭完成后才落（回调里可以再开别的 sheet）。
// 触发件只放纯视觉，不要在里面再放 Pressable。
import type { ReactElement } from "react";
import { Pressable } from "react-native";

import { Sheet } from "../../infra/sheet/Sheet.tsx";
import { useSheet } from "../../infra/sheet/useSheet.ts";
import { ChoiceSheet, type ChoiceOption } from "../choice-sheet/ChoiceSheet.tsx";

/** 菜单项：只有标签——系统菜单行装不下 ChoiceSheet 那种说明句。 */
export type MenuOption<T extends string> = Pick<ChoiceOption<T>, "value" | "label" | "testID">;

export interface MenuProps<T extends string> {
  readonly title: string;
  readonly options: ReadonlyArray<MenuOption<T>>;
  readonly value: T;
  readonly onSelect: (value: T) => void;
  readonly testID: string;
  readonly accessibilityLabel?: string;
  readonly children: ReactElement;
}

export function Menu<T extends string>({
  title,
  options,
  value,
  onSelect,
  testID,
  accessibilityLabel,
  children,
}: MenuProps<T>) {
  const sheet = useSheet<T>();
  const open = async () => {
    const outcome = await sheet.present();
    if (outcome.status === "confirmed") onSelect(outcome.value);
  };
  return (
    <>
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        onPress={() => void open()}
      >
        {children}
      </Pressable>
      <Sheet controller={sheet} testID={`${testID}-native-sheet`}>
        <ChoiceSheet
          title={title}
          options={options}
          value={value}
          testID={testID}
          onSelect={sheet.confirm}
        />
      </Sheet>
    </>
  );
}
