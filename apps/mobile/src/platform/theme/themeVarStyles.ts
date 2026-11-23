// `vars()` 装配层——本文件是 mobile 里唯一 import `nativewind` 的地方（`nativewind` 在 vitest/jsdom
// 下 import 即 SyntaxError，故与可单测的 `themeVars.ts` 分家；vitest 里由 `__mocks__/nativewind.ts` 顶替）。
import { vars } from "nativewind";

import {
  COLOR_PREFERENCES,
  UP_TONES,
  type ColorPreference,
  type UpTone,
} from "@sigla/trade-settings";

import {
  paletteTable,
  SCREEN_SURFACES,
  SURFACE_LEVELS,
  type ScreenSurface,
  type SurfaceLevel,
} from "./palette";
import type { ResolvedTheme } from "./themePreference";
import { toThemeVars } from "./themeVars";

const RESOLVED_THEMES: readonly ResolvedTheme[] = ["light", "dark"];

type ThemeVarStylesTable = Record<
  ScreenSurface,
  Record<
    SurfaceLevel,
    Record<ResolvedTheme, Record<ColorPreference, Record<UpTone, ReturnType<typeof vars>>>>
  >
>;

// 每组只建一次：`vars()` 每次调用都会往 interop 的 opaqueStyles WeakMap 里塞一条新记录，
// 放进 render 里就是每帧一条 + 每帧新引用触发下游重渲。3 屏型 × 2 层级 × 2 主题 × 3 档 × 2 冷暖共 72 组，
// 模块加载期建完——配色偏好切换只是换根 View 的 `style` 引用，不重建 runtime（SIGLA-801）。
export const themeVarStyles: ThemeVarStylesTable = Object.fromEntries(
  SCREEN_SURFACES.map((surface) => [
    surface,
    Object.fromEntries(
      SURFACE_LEVELS.map((level) => [
        level,
        Object.fromEntries(
          RESOLVED_THEMES.map((theme) => [
            theme,
            Object.fromEntries(
              COLOR_PREFERENCES.map((preference) => [
                preference,
                Object.fromEntries(
                  UP_TONES.map((upTone) => [
                    upTone,
                    vars(toThemeVars(paletteTable[surface][level][theme][preference][upTone])),
                  ]),
                ),
              ]),
            ),
          ]),
        ),
      ]),
    ),
  ]),
) as ThemeVarStylesTable;
