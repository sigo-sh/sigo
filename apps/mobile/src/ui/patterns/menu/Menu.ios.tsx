import { Picker, RNHostView, Menu as SwiftMenu, Text as SwiftText } from "@expo/ui/swift-ui";
import {
  accessibilityIdentifier,
  pickerStyle,
  accessibilityLabel as swiftAccessibilityLabel,
  tag,
  tint,
} from "@expo/ui/swift-ui/modifiers";
// pull-down 菜单（iOS）：原生 SwiftUI `Menu` + inline `Picker`，勾选由系统画。
// Android 与测试走 `Menu.tsx` 的 ChoiceSheet 退化实现。
import type { ReactElement } from "react";

import { useThemeColors } from "../../../platform/theme/useThemeColors.ts";
import { SwiftUIHost } from "../../infra/swift-ui-host/SwiftUIHost.tsx";
import type { MenuOption } from "./Menu.tsx";

interface MenuProps<T extends string> {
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
  const colors = useThemeColors();
  return (
    <SwiftUIHost matchContents>
      <SwiftMenu
        label={<RNHostView matchContents>{children}</RNHostView>}
        modifiers={[
          accessibilityIdentifier(testID),
          ...(accessibilityLabel === undefined
            ? []
            : [swiftAccessibilityLabel(accessibilityLabel)]),
        ]}
      >
        <Picker<T>
          label={title}
          selection={value}
          onSelectionChange={onSelect}
          modifiers={[pickerStyle("inline"), tint(colors.fillPrimary)]}
        >
          {options.map((option) => (
            <SwiftText key={option.value} modifiers={[tag(option.value)]}>
              {option.label}
            </SwiftText>
          ))}
        </Picker>
      </SwiftMenu>
    </SwiftUIHost>
  );
}
