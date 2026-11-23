// 原语 · 导航栏标题胶囊按钮（对话头的 bot 名、行情页的币对块）：44 高胶囊，与系统栏按钮玻璃圆视觉同高
// （`iosMetrics["bar-button"]`），左内距 6 让 32 的头像 / logo 与胶囊同心。
//
// iOS 26+：SwiftUI `Button`（plain）+ `glassEffect(.regular.interactive(), in: .capsule)`，按下玻璃放大发亮、
// 跟手高光、松手回弹，与返回键等系统栏按钮同一套反馈。RN 内容经 `RNHostView` 托进 SwiftUI label
// （同 `ActionMenu` 接法），点按归 SwiftUI Button。iOS < 26 / Android 无系统玻璃，退回无底 `Pressable`。
//
// 🔒 children 只放纯视觉（头像 / Text / Tag / Icon），别放 Pressable：iOS 上点按归 SwiftUI Button。
// 🔒 只用于控件与导航层（ADR-0203 决策 7）；内容层不上玻璃。
import type { ReactNode } from "react";
import { Platform, Pressable, View } from "react-native";
import { RNHostView, Button as SwiftButton } from "@expo/ui/swift-ui";
import {
  accessibilityIdentifier,
  buttonStyle,
  glassEffect,
  accessibilityLabel as swiftAccessibilityLabel,
} from "@expo/ui/swift-ui/modifiers";

import { supportsLiquidGlass } from "../../foundation/liquidGlass";
import { SwiftUIHost } from "../../infra/swift-ui-host/SwiftUIHost";

interface HeaderCapsuleButtonProps {
  readonly accessibilityLabel: string;
  readonly onPress: () => void;
  readonly testID?: string;
  /** 胶囊内容（横排、垂直居中、间距 8）：前导 32 头像 / logo + 名字等纯视觉件。 */
  readonly children: ReactNode;
}

const CONTENT_CLASS =
  "h-[44px] min-w-0 max-w-full flex-row items-center gap-[8px] rounded-full pl-[6px] pr-[14px]";

export function HeaderCapsuleButton({
  accessibilityLabel,
  onPress,
  testID,
  children,
}: HeaderCapsuleButtonProps) {
  if (!supportsLiquidGlass(Platform))
    return (
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        onPress={onPress}
        className={CONTENT_CLASS}
      >
        {children}
      </Pressable>
    );
  // testID 只挂 SwiftUI Button 的 identifier，不挂 Host：两处都挂会让按 id 点击的自动化判歧义（SIGLA-2372）
  return (
    <SwiftUIHost matchContents>
      <SwiftButton
        onPress={onPress}
        modifiers={[
          buttonStyle("plain"),
          glassEffect({ glass: { variant: "regular", interactive: true }, shape: "capsule" }),
          swiftAccessibilityLabel(accessibilityLabel),
          ...(testID === undefined ? [] : [accessibilityIdentifier(testID)]),
        ]}
      >
        <RNHostView matchContents>
          <View className={CONTENT_CLASS}>{children}</View>
        </RNHostView>
      </SwiftButton>
    </SwiftUIHost>
  );
}
