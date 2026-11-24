import { generatedThemeClassTokens } from "./palette.generated";
import type { ThemePalette } from "./palette";

/** className token → NativeWind CSS 变量名。 */
export function themeVarName(token: string): string {
  return `--color-${token}`;
}

/**
 * 实心 hex → `"R G B"` 通道串：只有通道串形态才吃得下 `bg-primary/15` 这类 alpha 修饰符。
 * 半透明 rgba 值原样透传（拆不出通道，也没有消费点用它的 alpha 修饰符）。
 */
function encodeVarValue(value: string): string {
  if (!value.startsWith("#")) return value;
  return [1, 3, 5]
    .map((index) => parseInt(value.slice(index, index + 2), 16))
    .join(" ");
}

export function toThemeVars(palette: ThemePalette): Record<string, string> {
  return Object.fromEntries(
    generatedThemeClassTokens.map(({ token, key }) => [
      themeVarName(token),
      encodeVarValue(palette[key]),
    ]),
  );
}
