// 子树局部主题：组件 Gallery 单组件页在页内切 light / dark（SIGLA-1592）；`Screen` 声明屏型、sheet 宿主把
// body 放进 elevated 层级（ADR-0195 决策 3 / 4）。不改全局偏好。
// 两侧一起切：className 侧靠子树根 View 上的 `vars()`（就近覆盖根 View 那份变量），imperative 侧靠
// `ThemeOverrideContext` / `ScreenSurfaceContext` / `SurfaceLevelContext`（`useThemeColors` 读它们）。
// 配色偏好 / 冷暖仍跟全局走。
// 原生 sheet（`Sheet`）的 body 留在声明它的子树里，由 `Sheet` 自己再套一层本 scope（屏型 × elevated）。
import type { ReactNode } from "react";
import { View, type ViewStyle } from "react-native";

import { useColorPreference, useUpTone } from "@sigla/trade-settings";

import type { ScreenSurface, SurfaceLevel } from "./palette";
import type { ResolvedTheme } from "./themePreference";
import {
  ScreenSurfaceContext,
  SurfaceLevelContext,
  ThemeOverrideContext,
  useResolvedTheme,
  useScreenSurface,
  useSurfaceLevel,
} from "./themeState";
import { themeVarStyles } from "./themeVarStyles";

export function ThemeScope({
  theme,
  surface,
  level,
  className,
  style,
  testID,
  children,
}: {
  /** 缺省沿用所在子树的主题。 */
  readonly theme?: ResolvedTheme;
  /** 缺省沿用所在子树的屏型。 */
  readonly surface?: ScreenSurface;
  /** 缺省沿用所在子树的层级。 */
  readonly level?: SurfaceLevel;
  readonly className?: string;
  /** 布局补充（如 `Screen` 让开透明原生头的顶距）；主题变量 style 恒在前。 */
  readonly style?: ViewStyle;
  readonly testID?: string;
  readonly children: ReactNode;
}) {
  const inheritedTheme = useResolvedTheme();
  const inheritedSurface = useScreenSurface();
  const inheritedLevel = useSurfaceLevel();
  const colorPreference = useColorPreference();
  const upTone = useUpTone();
  const resolvedTheme = theme ?? inheritedTheme;
  const resolvedSurface = surface ?? inheritedSurface;
  const resolvedLevel = level ?? inheritedLevel;
  const vars =
    themeVarStyles[resolvedSurface][resolvedLevel][resolvedTheme][colorPreference][upTone];
  return (
    <ThemeOverrideContext value={resolvedTheme}>
      <ScreenSurfaceContext value={resolvedSurface}>
        <SurfaceLevelContext value={resolvedLevel}>
          <View
            testID={testID}
            className={className}
            style={style === undefined ? vars : [vars, style]}
          >
            {children}
          </View>
        </SurfaceLevelContext>
      </ScreenSurfaceContext>
    </ThemeOverrideContext>
  );
}
