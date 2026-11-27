import { generatedThemeClassTokens } from "./palette.generated.ts";
import type { ThemePalette } from "./palette.ts";

/** className token → NativeWind CSS 变量名。 */
export function themeVarName(token: string): string {
  return `--color-${token}`;
}

/** 实心 hex → `"R G B"` 通道串：只有通道串形态才吃得下 `bg-fill-primary/15` 这类 alpha 修饰符。 */
function channels(value: string): string {
  return [1, 3, 5].map((index) => parseInt(value.slice(index, index + 2), 16)).join(" ");
}

/**
 * 调色板 → CSS 变量。生成器标了 `channels` 的 token（四档都是实心 hex）写通道串，
 * 与 tailwind 的 `rgb(var(--x) / <alpha-value>)` 对上；其余原样透传。
 * 该平台没有的槽（可选键）不写变量。
 */
export function toThemeVars(palette: ThemePalette): Record<string, string> {
  return Object.fromEntries(
    generatedThemeClassTokens.flatMap(({ token, key, channels: encode }) => {
      const value = palette[key];
      if (value === undefined) return [];
      return [[themeVarName(token), encode ? channels(value) : value]];
    }),
  );
}
