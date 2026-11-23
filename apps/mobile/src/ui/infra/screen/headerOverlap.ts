// 原生导航栏盖住屏体的高度（SIGLA-1698）：`Header` 与 `Screen` 同一份透明口径。
import { createContext, useContext } from "react";
import { Platform } from "react-native";
import { HeaderHeightContext } from "expo-router/react-navigation";

import { supportsLiquidGlass } from "../../foundation/liquidGlass";

/**
 * 原生头是否透明（SIGLA-1698 / ADR-0203 决策 3 / 7）：iOS 26+ 栏是满宽玻璃底板；iOS < 26 与 Android
 * 无玻璃，保持不透明头（内容排在栏下）。透明头下默认由 `Screen` 整屏让开栏高；只有声明 `underHeader`
 * 的屏让内容从玻璃底板下滚过（主滚动容器配 `contentInsetAdjustmentBehavior="automatic"`，交 scroll edge effect 分层）。
 */
export const HEADER_TRANSPARENT = supportsLiquidGlass(Platform);

/**
 * root Stack push 屏的基础 header options（SIGLA-1698）：首帧就开原生头（透明口径与 `Header` 一致），
 * 屏内 `Header` 挂载后再补标题 / 槽位 / 配色。不先开的话首帧 header 高为 0，量顶距的件（对话列表）会跳一次。
 */
export const PUSH_HEADER_BASE_OPTIONS = {
  headerShown: true,
  title: "",
  headerTransparent: HEADER_TRANSPARENT,
  headerBackButtonDisplayMode: "minimal",
} as const;

/** `Screen` 已经替子树处理过的剩余遮挡：null = 子树不在 `Screen` 里，按栏高算。 */
export const HeaderOverlapContext = createContext<number | null>(null);

/**
 * 原生头还盖着子树顶部的高度：不透明头、或 `Screen` 已整屏让开时为 0；`underHeader` 屏里为栏高（安全区 + 栏）。
 * 给自己量顶距的件用（对话列表的顶部内边距与滚动定位偏移、`Header` 的 sub 行）。
 */
export function useHeaderOverlap(): number {
  // 读 context 而不是 `useHeaderHeight()`：后者在导航屏之外（如 sheet 宿主里）直接抛错，这里按「无栏」给 0。
  const height = useContext(HeaderHeightContext) ?? 0;
  const handled = useContext(HeaderOverlapContext);
  if (handled !== null) return handled;
  return HEADER_TRANSPARENT ? height : 0;
}
