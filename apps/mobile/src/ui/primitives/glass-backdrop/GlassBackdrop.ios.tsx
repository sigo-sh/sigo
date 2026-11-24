import { Rectangle } from "@expo/ui/swift-ui";
import { foregroundStyle, glassEffect } from "@expo/ui/swift-ui/modifiers";
// Liquid Glass 背板（iOS 26+）：走 `@expo/ui` 的 SwiftUI `glassEffect`。
// 透明 `Rectangle` 挂玻璃——玻璃画在视图背后，内容透明故只剩材质；Rectangle 贪婪撑满 Host。
import { StyleSheet } from "react-native";

import { SwiftUIHost } from "../../infra/swift-ui-host/SwiftUIHost.tsx";

export type GlassBackdropShape = "capsule" | "circle" | { readonly cornerRadius: number };

interface GlassBackdropProps {
  readonly shape: GlassBackdropShape;
}

export function GlassBackdrop({ shape }: GlassBackdropProps) {
  return (
    <SwiftUIHost pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Rectangle
        modifiers={[
          foregroundStyle("clear"),
          typeof shape === "string"
            ? glassEffect({ glass: { variant: "regular" }, shape })
            : glassEffect({
                glass: { variant: "regular" },
                shape: "roundedRectangle",
                cornerRadius: shape.cornerRadius,
              }),
        ]}
      />
    </SwiftUIHost>
  );
}
