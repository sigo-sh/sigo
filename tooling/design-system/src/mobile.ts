// mobile 产物五份：
// - apps/mobile/src/platform/theme/palette.generated.ts——两档 palette 的扁平键值表。
//   键 = token 名的 camelCase（`muted-foreground` → `mutedForeground`，ADR-0184 决策 2 / SIGLA-1577）；
//   className 侧直接用 token 名本身，两侧同名、只差大小写写法。
// - apps/mobile/src/platform/theme/fontSize.generated.js——tailwind `fontSize` 扩展（ADR-0186）。
//   CommonJS：tailwind.config.js 由 Node 直接 require（palette.test.ts 也是），读不了 TS。
// - apps/mobile/src/platform/theme/typeRamp.generated.ts——同一阶梯的数字常量，给 className 够不着的
//   RN style 侧（盘口自适应字号的基准、分享卡）读，键同 palette 走 camelCase（ADR-0186「阶梯」）。
// - apps/mobile/src/platform/theme/borderRadius.generated.js——tailwind `borderRadius`（fixed 具名档，ADR-0203）。
// - apps/mobile/src/platform/theme/shape.generated.ts——同一 fixed 档的数字 + iOS 三档控件高（ADR-0203 决策 5）。
import {
  COLOR_TOKENS,
  CONTROL_HEIGHTS,
  ELEVATION,
  IOS_METRICS,
  MOBILE_TYPE_RAMP,
  RADIUS,
  type ColorToken,
} from "@sigla/design-tokens";

import { GENERATED_BANNER, valueFor } from "./resolve";

const colorEntries = Object.entries(COLOR_TOKENS) as [string, ColorToken][];

export function mobilePaletteKey(token: string): string {
  return token.replace(/-([a-z0-9])/g, (_, char: string) => char.toUpperCase());
}

function palette(scheme: "light" | "dark"): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, token] of colorEntries) {
    const value = valueFor(token.values, "mobile", scheme);
    if (value !== undefined) out[mobilePaletteKey(name)] = value;
  }
  return out;
}

/**
 * 作用域覆写（ADR-0195 决策 3 / 4 + Addendum 2026-10-26）：grouped / chat 屏与 sheet 子树（elevated）只覆写声明了的槽，
 * 其余沿用 base（plain）。
 */
function scopeOverrides(
  scope: "grouped" | "chat" | "elevated",
  scheme: "light" | "dark",
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, token] of colorEntries) {
    const value = token[scope]?.[`mobile-${scheme}`];
    if (value !== undefined) out[mobilePaletteKey(name)] = value;
  }
  return out;
}

/** RN `boxShadow` 串，键 = 档名 camelCase；mobile 档 absent 的不产出（ADR-0195 决策 5）。 */
function elevation(scheme: "light" | "dark"): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, values] of Object.entries(ELEVATION)) {
    const value = valueFor(values, "mobile", scheme);
    if (value !== undefined) out[mobilePaletteKey(name)] = value;
  }
  return out;
}

function runtimeKeys(): string[] {
  return colorEntries
    .filter(([, token]) => token.runtime && valueFor(token.values, "mobile", "dark") !== undefined)
    .map(([name]) => mobilePaletteKey(name));
}

export function renderMobilePalette(): string {
  return [
    `// ${GENERATED_BANNER}.`,
    "// 源：packages/design-tokens（ADR-0184）；改值改源后重新生成：pnpm tokens:generate",
    "",
    `export const generatedPalettes = ${JSON.stringify({ dark: palette("dark"), light: palette("light") })} as const;`,
    "",
    "/** grouped 屏作用域里覆写的槽；未列出的沿用上表（上表 = plain 屏）。 */",
    `export const generatedGroupedOverrides = ${JSON.stringify({ dark: scopeOverrides("grouped", "dark"), light: scopeOverrides("grouped", "light") })} as const;`,
    "",
    "/** chat 屏作用域里覆写的槽；未列出的沿用上表。 */",
    `export const generatedChatOverrides = ${JSON.stringify({ dark: scopeOverrides("chat", "dark"), light: scopeOverrides("chat", "light") })} as const;`,
    "",
    "/** sheet / 浮层子树（elevated 作用域）里覆写的槽，优先于 grouped / chat；未列出的沿用上表。 */",
    `export const generatedElevatedOverrides = ${JSON.stringify({ dark: scopeOverrides("elevated", "dark"), light: scopeOverrides("elevated", "light") })} as const;`,
    "",
    "/** 抬升阴影：RN `boxShadow` 串（New Architecture）。 */",
    `export const generatedElevation = ${JSON.stringify({ dark: elevation("dark"), light: elevation("light") })} as const;`,
    "",
    "/** 运行期由 `@sigla/trade-settings` 按配色偏好重解析的键；上表里它们的值只是 classic + cool 默认档。 */",
    `export const runtimePaletteKeys = ${JSON.stringify(runtimeKeys())} as const;`,
    "",
  ].join("\n");
}

type TailwindFontSize = [size: string, options: { lineHeight: string }];

/** 字号阶梯 → tailwind v3 `fontSize` 元组（带行高），类名即 `text-<档名>`。 */
export function mobileFontSize(): Record<string, TailwindFontSize> {
  return Object.fromEntries(
    Object.entries(MOBILE_TYPE_RAMP).map(([name, step]): [string, TailwindFontSize] => [
      name,
      [`${step.size}px`, { lineHeight: `${step.lineHeight}px` }],
    ]),
  );
}

export function renderMobileFontSize(): string {
  return [
    `// ${GENERATED_BANNER}.`,
    "// 源：packages/design-tokens 的 MOBILE_TYPE_RAMP（ADR-0186）；改值改源后重新生成：pnpm tokens:generate",
    "// tailwind.config.js 的 `theme.fontSize` 原样消费（整体覆写）：类名 `text-caption` … `text-display-lg`。",
    "",
    `module.exports = ${JSON.stringify(mobileFontSize())};`,
    "",
  ].join("\n");
}

interface MobileTypeStepNumbers {
  readonly size: number;
  readonly lineHeight: number;
}

/** 字号阶梯 → RN style 用的数字表（不带 usage），键 = 档名 camelCase（`title-lg` → `titleLg`）。 */
export function mobileTypeRamp(): Record<string, MobileTypeStepNumbers> {
  return Object.fromEntries(
    Object.entries(MOBILE_TYPE_RAMP).map(([name, step]): [string, MobileTypeStepNumbers] => [
      mobilePaletteKey(name),
      { size: step.size, lineHeight: step.lineHeight },
    ]),
  );
}

export function renderMobileTypeRamp(): string {
  return [
    `// ${GENERATED_BANNER}.`,
    "// 源：packages/design-tokens 的 MOBILE_TYPE_RAMP（ADR-0186）；改值改源后重新生成：pnpm tokens:generate",
    "// className 侧用 `text-<档名>`；只有 RN style 必须给数字的地方（自适应字号基准、分享卡）读这里。",
    "",
    `export const typeRamp = ${JSON.stringify(mobileTypeRamp())} as const;`,
    "",
  ].join("\n");
}

/** fixed 圆角档 → tailwind `borderRadius`（整体覆写）：`none` + 各档 px 串，类名 `rounded-<档名>`。 */
export function mobileBorderRadius(): Record<string, string> {
  return {
    none: "0px",
    ...Object.fromEntries(Object.entries(RADIUS).map(([name, value]) => [name, `${value}px`])),
  };
}

export function renderMobileBorderRadius(): string {
  return [
    `// ${GENERATED_BANNER}.`,
    "// 源：packages/design-tokens 的 RADIUS（fixed 类，ADR-0203 决策 5）；改值改源后重新生成：pnpm tokens:generate",
    "// tailwind.config.js 的 `theme.borderRadius` 原样消费（整体覆写）。capsule / concentric 是算式，见 `ui/foundation/radius.ts`。",
    "",
    `module.exports = ${JSON.stringify(mobileBorderRadius())};`,
    "",
  ].join("\n");
}

export function renderMobileShape(): string {
  return [
    `// ${GENERATED_BANNER}.`,
    "// 源：packages/design-tokens 的 RADIUS / CONTROL_HEIGHTS / IOS_METRICS（ADR-0203 / ADR-0228 决策 5）；改值改源后重新生成：pnpm tokens:generate",
    "",
    "/** fixed 圆角具名档（px）。 */",
    `export const fixedRadius = ${JSON.stringify(RADIUS)} as const;`,
    "",
    "/** 按钮三档高（px）= iOS `controlSize` small / regular / large 实测值。 */",
    `export const controlHeights = ${JSON.stringify(CONTROL_HEIGHTS.mobile)} as const;`,
    "",
    "/** iOS 27 实测尺寸（px / pt，ADR-0228 决策 5）：视觉边界与 SwiftUI 布局框分列。 */",
    `export const iosMetrics = ${JSON.stringify(IOS_METRICS)} as const;`,
    "",
  ].join("\n");
}

/** Mobile kit 生成器（`tooling/design-canvas` 的 gen_kit.py）读的尺寸表：与 canvas `--ios-*` / `--control-mobile-*` 同源。 */
export function renderKitMetrics(): string {
  return `${JSON.stringify({ ios: IOS_METRICS, control: CONTROL_HEIGHTS.mobile }, null, 2)}\n`;
}
