// 长按上下文菜单（iOS）：原生 SwiftUI `ContextMenu`（Trigger / Preview / Items 三槽）。
// Android 与测试走 `ContextMenu.tsx` 的 ChoiceSheet 退化实现。
import { useState, type ComponentProps, type ReactElement } from "react";
import { Pressable, View } from "react-native";
import {
  RNHostView,
  Button as SwiftButton,
  ContextMenu as SwiftContextMenu,
} from "@expo/ui/swift-ui";

import { SwiftUIHost } from "../../infra/swift-ui-host/SwiftUIHost";
import type { ContextMenuAction } from "./ContextMenu";

interface IosContextMenuProps<K extends string> {
  readonly title: string;
  readonly actions: ReadonlyArray<ContextMenuAction<K>>;
  readonly onAction: (key: K) => void;
  readonly preview?: ReactElement;
  readonly onPress?: () => void;
  readonly onPressIn?: () => void;
  readonly testID: string;
  readonly children: ReactElement;
}

export function ContextMenu<K extends string>({
  actions,
  onAction,
  preview,
  onPress,
  onPressIn,
  testID,
  children,
}: IosContextMenuProps<K>) {
  const [width, setWidth] = useState<number>();
  return (
    <View testID={testID} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
      <SwiftUIHost matchContents={{ vertical: true }}>
        <SwiftContextMenu>
          <SwiftContextMenu.Items>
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
          </SwiftContextMenu.Items>
          <SwiftContextMenu.Trigger>
            <RNHostView matchContents>
              <View
                testID={`${testID}-content`}
                style={width === undefined ? undefined : { width }}
              >
                {onPress === undefined ? (
                  children
                ) : (
                  <Pressable accessibilityRole="button" onPress={onPress} onPressIn={onPressIn}>
                    {children}
                  </Pressable>
                )}
              </View>
            </RNHostView>
          </SwiftContextMenu.Trigger>
          {preview !== undefined && (
            <SwiftContextMenu.Preview>
              <RNHostView matchContents>{preview}</RNHostView>
            </SwiftContextMenu.Preview>
          )}
        </SwiftContextMenu>
      </SwiftUIHost>
    </View>
  );
}
