// 动作型 pull-down 菜单（iOS）：原生 SwiftUI `Menu` + `Button(systemImage:)`。
// Android 与测试走 `ActionMenu.tsx` 的 ChoiceSheet 退化实现。
import type { ComponentProps, ReactElement } from "react";
import { RNHostView, Button as SwiftButton, Menu as SwiftMenu } from "@expo/ui/swift-ui";
import {
  accessibilityIdentifier,
  accessibilityLabel as swiftAccessibilityLabel,
} from "@expo/ui/swift-ui/modifiers";

import { SwiftUIHost } from "../../infra/swift-ui-host/SwiftUIHost";
import type { ActionMenuAction } from "./ActionMenu";

export interface IosActionMenuProps<K extends string> {
  readonly title: string;
  readonly actions: ReadonlyArray<ActionMenuAction<K>>;
  readonly onAction: (key: K) => void;
  readonly testID: string;
  readonly accessibilityLabel?: string;
  readonly children: ReactElement;
}

export function ActionMenu<K extends string>({
  actions,
  onAction,
  testID,
  accessibilityLabel,
  children,
}: IosActionMenuProps<K>) {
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
        {actions.map((action) => (
          <SwiftButton
            key={action.key}
            {...({
              label: action.label,
              onPress: () => onAction(action.key),
              ...(action.systemImage === undefined
                ? {}
                : {
                    systemImage:
                      action.systemImage as unknown as ComponentProps<
                        typeof SwiftButton
                      >["systemImage"],
                  }),
              ...(action.tone === "destructive" ? { role: "destructive" as const } : {}),
            } as ComponentProps<typeof SwiftButton>)}
          />
        ))}
      </SwiftMenu>
    </SwiftUIHost>
  );
}
