// palette → NativeWind CSS 变量的**编码**层（SIGLA-520）。纯函数、零 nativewind 依赖，故可单测；
// 真正调 `vars()` 建样式对象的那一步在同目录 `themeVarStyles.ts`（`nativewind` 在 vitest/jsdom 下
// 直接 import 就 SyntaxError，必须与可测层分开）。
//
// 为什么走 `vars()` 而不是 global.css 的 `:root` / `.dark:root`：
// NativeWind 的 `:root` 变量按 light/dark 两档存，运行时靠 `colorScheme` observable 选档；而
// `colorScheme.set()` 在**非 test 环境只调 `Appearance.setColorScheme()`**（react-native-css-interop
// appearance-observables.js），RN 的 `Appearance.setColorScheme` **不发 change 事件**
// （react-native Libraries/Utilities/Appearance.js：只更新缓存），于是 interop 的 `systemColorScheme`
// 只能等 UIKit trait 变更绕一圈回来——这条链太细，主题正确性不该压在上面。
// 改成把变量从**我们自己的 store** 经 `vars()` 打在根 View 上：变量随 React 树继承（含就地声明的原生
// sheet body），
// 谁也不依赖 interop 的 colorScheme 解析。`colorScheme.set()` 仍然照调，但只为原生 chrome
// （键盘、原生滚动条、系统控件）跟随，见 `themeRuntime.ts`。
import type { ThemePalette } from "./palette";

/**
 * className token 名（= tailwind.config.js 的 color key = design-tokens 的 token 名，ADR-0184 决策 2）。
 * imperative 侧的 palette 键是同一个名字的 camelCase（`muted-foreground` → `mutedForeground`），
 * 机械投影、不另设映射表。`palette.test.ts` 钉死本表与 tailwind.config.js 逐字对齐。
 * 只走 imperative 的槽（scrim / switch-* / chart-*）不进本表。
 */
export const THEME_CLASS_TOKENS = [
  "background",
  "card",
  "fill",
  "fill-2",
  "fill-3",
  "chip",
  "float",
  "border",
  "hair",
  "foreground",
  "muted-foreground",
  "text-3",
  "long",
  "short",
  "long-fill",
  "short-fill",
  "warning",
  "long-wash",
  "short-wash",
  "primary",
  "primary-dim",
  "primary-foreground",
  "info",
  "on-fill",
  "disabled-text",
  "outcome-yes",
  "outcome-no",
  "outcome-yes-fill",
  "outcome-no-fill",
] as const satisfies readonly PaletteToken[];

/** token 名 → palette 键（kebab → camelCase）。 */
export type PaletteKeyOf<Token extends string> =
  Token extends `${infer Head}-${infer Char}${infer Rest}`
    ? `${Head}${Uppercase<Char>}${PaletteKeyOf<Rest>}`
    : Token;

/** palette 键 → token 名（camelCase → kebab，数字前也断开：`fill2` → `fill-2`）。 */
type TokenOf<Key extends string> = Key extends `${infer Char}${infer Rest}`
  ? Char extends Uppercase<Char>
    ? Char extends Lowercase<Char>
      ? Char extends `${number}`
        ? `-${Char}${TokenOf<Rest>}`
        : `${Char}${TokenOf<Rest>}`
      : `-${Lowercase<Char>}${TokenOf<Rest>}`
    : `${Char}${TokenOf<Rest>}`
  : "";

type PaletteToken = TokenOf<keyof ThemePalette>;

export function paletteKeyOf<Token extends PaletteToken>(token: Token): PaletteKeyOf<Token> {
  return token.replace(/-([a-z0-9])/g, (_, char: string) =>
    char.toUpperCase(),
  ) as PaletteKeyOf<Token>;
}

export function themeVarName(token: string): string {
  return `--color-${token}`;
}

/**
 * 实心 hex → `"R G B"` 通道串：Tailwind 把这类 token 编成
 * `rgb(var(--color-x) / <alpha-value>)`，只有通道串形态才吃得下 `bg-primary/15` 这种 alpha 修饰符。
 * 半透明 rgba 值原样透传（拆不出通道，也没有消费点用它的 alpha 修饰符）。
 */
function encodeVarValue(value: string): string {
  if (!value.startsWith("#")) return value;
  const channels = [1, 3, 5].map((index) => parseInt(value.slice(index, index + 2), 16));
  return channels.join(" ");
}

export function toThemeVars(palette: ThemePalette): Record<string, string> {
  return Object.fromEntries(
    THEME_CLASS_TOKENS.map((token) => [
      themeVarName(token),
      encodeVarValue(palette[paletteKeyOf(token)]),
    ]),
  );
}
