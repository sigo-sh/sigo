// 玻璃圆按钮（iOS 26+）：`@expo/ui` SwiftUI `Button` + SF Symbol + `glass` / `glassProminent`。
// 字形、玻璃材质、按压态与无障碍回退全部归系统；Android 与旧 iOS 走 `GlassIconButton.tsx` 的实底圆。
import { Image, Button as SwiftButton } from "@expo/ui/swift-ui";
import {
  accessibilityIdentifier,
  buttonBorderShape,
  buttonStyle,
  font,
  foregroundStyle,
  frame,
  imageScale,
  accessibilityLabel as swiftAccessibilityLabel,
  disabled as swiftDisabled,
  tint,
} from "@expo/ui/swift-ui/modifiers";

import { iosMetrics } from "../../../platform/theme/shape.generated.ts";
import { useThemeColors } from "../../../platform/theme/useThemeColors.ts";
import { ICON_SF_SYMBOLS, type IconName } from "../../foundation/iconName.ts";
import { SwiftUIHost } from "../../infra/swift-ui-host/SwiftUIHost.tsx";

const GLASS_LABEL_PAD = 7;
const LABEL_FRAME = iosMetrics["bar-button"] - 2 * GLASS_LABEL_PAD;
const BAR_SYMBOL_POINT_SIZE = 17;

interface GlassIconButtonProps {
  readonly name: IconName;
  readonly accessibilityLabel: string;
  readonly onPress?: (() => void) | undefined;
  readonly variant?: "glass" | "prominent";
  readonly disabled?: boolean;
  readonly testID?: string | undefined;
}

export function GlassIconButton({
  name,
  accessibilityLabel,
  onPress,
  variant = "glass",
  disabled = false,
  testID,
}: GlassIconButtonProps) {
  const colors = useThemeColors();
  // 置灰的 prominent 退回常规玻璃：系统把深填充整体调淡后字形近乎隐形。
  const prominent = variant === "prominent" && !disabled;
  // testID 只挂 SwiftUI Button；两处都挂会让 a11y 树同 id 出现两个可点节点。
  return (
    <SwiftUIHost matchContents>
      <SwiftButton
        onPress={onPress ?? (() => undefined)}
        modifiers={[
          buttonStyle(prominent ? "glassProminent" : "glass"),
          buttonBorderShape("circle"),
          ...(prominent ? [tint(colors.primary)] : []),
          foregroundStyle(prominent ? colors.primaryForeground : colors.foreground),
          swiftDisabled(disabled),
          swiftAccessibilityLabel(accessibilityLabel),
          ...(testID === undefined ? [] : [accessibilityIdentifier(testID)]),
        ]}
      >
        <Image
          systemName={ICON_SF_SYMBOLS[name]}
          modifiers={[
            font({ size: BAR_SYMBOL_POINT_SIZE, weight: "medium" }),
            imageScale("large"),
            frame({ width: LABEL_FRAME, height: LABEL_FRAME }),
          ]}
        />
      </SwiftButton>
    </SwiftUIHost>
  );
}
