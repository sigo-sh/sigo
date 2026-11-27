// Liquid Glass 背板（Android / iOS < 26 退化）：铺满父容器、垫在子节点底下的实色 `float` 面。
// iOS 26+ 由 metro 取 `GlassBackdrop.ios.tsx` 的真实 SwiftUI 玻璃。父容器自己给尺寸 / 圆角与内容，
// 本件只画材质、不吃触摸。只准用在控件与导航层，内容层不上玻璃。
import { StyleSheet, View } from "react-native";

export type GlassBackdropShape = "capsule" | "circle" | { readonly cornerRadius: number };

interface GlassBackdropProps {
  readonly shape: GlassBackdropShape;
}

export function GlassBackdrop({ shape }: GlassBackdropProps) {
  const borderRadius = typeof shape === "string" ? 999 : Math.max(0, shape.cornerRadius);
  return (
    <View
      pointerEvents="none"
      className="absolute inset-0 bg-surface-float"
      style={[StyleSheet.absoluteFill, { borderRadius }]}
    />
  );
}
