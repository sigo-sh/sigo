// 原语 · Liquid Glass 背板（SIGLA-1690 / ADR-0203 决策 7）：铺满父容器、垫在 RN 子节点底下的一块系统玻璃，
// 走 `@expo/ui` 的 SwiftUI `glassEffect`。父容器自己给形状（尺寸 / 圆角）与内容，本件只画材质，不吃触摸。
//
// 🔒 只准用在控件与导航层（sheet 部分高度档、聊天输入胶囊、对话头、行情币对标题、浮动按钮、技能 `/` 命令面板）；
// 内容层（Card / Row / Callout / 聊天气泡 / 资产卡）不上玻璃（HIG：Don't use Liquid Glass in the content layer）。
// 玻璃之上不再叠玻璃。技能面板和输入胶囊之间留缝，两块玻璃不重叠。
// 渲染前先用 `supportsLiquidGlass(Platform)` 判可用：iOS < 26 / Android 由调用方退回现行 `--float` 实色。
//
// 实现：一块透明 `Rectangle` 挂 `glassEffect`——玻璃画在视图背后，内容透明故只剩材质；`Rectangle` 贪婪撑满 Host。
import { StyleSheet } from "react-native";
import { Rectangle } from "@expo/ui/swift-ui";
import { foregroundStyle, glassEffect } from "@expo/ui/swift-ui/modifiers";

import { SwiftUIHost } from "../../infra/swift-ui-host/SwiftUIHost";

export type GlassBackdropShape = "capsule" | "circle" | { readonly cornerRadius: number };

interface GlassBackdropProps {
  /** 玻璃的形状（决定边缘高光）；须与父容器的圆角一致。 */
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
