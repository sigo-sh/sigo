/**
 * 画板 token 样式表（`docs/design/sigo-desk.css`、`sigo-ios.css`、`sigo-android.css`）的生成器。
 *
 * 画布里的画板只引用这两份样式表的变量，名字与 web `theme.css` 相同（`--status-attention`、
 * `--fg-muted`、`--elevation-lift` …），值取对应 mode：Desk / Web 画板取 web 档，
 * iOS / iPad 画板取 ios 档，Android 画板取 android 档。absent 的槽不产出。
 * Desk / Web 样式表另带 web 的圆角档位（`--radius-row` …）和字体栈（`--font-sans` / `--font-mono`），
 * 画板圆角和字体也走 token（决策 0055）。
 */
import { FONT_MONO, FONT_SANS } from "./css.ts";
import { resolveTokenValue, type Mode } from "./modes.ts";
import { ELEVATION, elevationTokenName, webRadiusDeclarations } from "./rules.ts";
import { COLOR_TOKENS, type ColorToken } from "./semantic.ts";

export interface BoardStylesheet {
  /** 相对仓库根。 */
  readonly path: string;
  readonly content: string;
}

interface SheetSpec {
  readonly path: string;
  readonly title: string;
  readonly prefix: string;
  readonly platform: "web" | "ios" | "android";
}

const SHEETS: readonly SheetSpec[] = [
  { path: "docs/design/sigo-desk.css", title: "Desktop / Web", prefix: "sd", platform: "web" },
  { path: "docs/design/sigo-ios.css", title: "iOS / iPad", prefix: "si", platform: "ios" },
  { path: "docs/design/sigo-android.css", title: "Android", prefix: "sa", platform: "android" },
];

function declarations(mode: Mode): string[] {
  const colors = Object.entries(COLOR_TOKENS as Readonly<Record<string, ColorToken>>).flatMap(
    ([name, token]) => {
      const value = resolveTokenValue(token.values[mode]);
      return value === undefined ? [] : [`  --${name}: ${value};`];
    },
  );
  const shadows = Object.entries(ELEVATION).flatMap(([name, values]) => {
    const value = resolveTokenValue(values[mode]);
    return value === undefined ? [] : [`  --${elevationTokenName(name)}: ${value};`];
  });
  return [...colors, ...shadows];
}

/** 与主题无关的形状与字体：只有 Desk / Web 样式表产出，值与 web theme.css 相同。 */
function shapeValues(platform: SheetSpec["platform"]): readonly (readonly [string, string])[] {
  if (platform !== "web") return [];
  return [
    ...webRadiusDeclarations().map(({ name, value }) => [`radius-${name}`, value] as const),
    ["font-sans", FONT_SANS],
    ["font-mono", FONT_MONO],
  ];
}

function shapeDeclarations(platform: SheetSpec["platform"]): string[] {
  return shapeValues(platform).map(([name, value]) => `  --${name}: ${value};`);
}

/** Desk / Web 画板样式表额外产出的形状与字体变量名：不是颜色 token，但画板可以引用。 */
export function boardShapeNames(): readonly string[] {
  return shapeValues("web").map(([name]) => name);
}

function renderSheet({ title, prefix, platform }: SheetSpec): string {
  const block = (scheme: "dark" | "light") => [
    `.${prefix}-${scheme} {`,
    `  color-scheme: ${scheme};`,
    ...declarations(`${platform}-${scheme}`),
    ...shapeDeclarations(platform),
    "}",
  ];
  return [
    `/* 生成产物，勿手改。由 packages/design-tokens/scripts/generate.ts 生成，改值改 packages/design-tokens/src 后运行 pnpm tokens:generate。`,
    `   Sigo ${title} 画板 token 样式表：变量名与 web theme.css 相同，值取 ${platform} 档；画板根元素挂 .${prefix}-dark / .${prefix}-light。`,
    `   画板只引用这里的变量，不在自己的 <style> 里写色值。画布里它是上传的资源，改动后要重新上传并替换各画板的 /_blob/ 地址。 */`,
    ...block("dark"),
    ...block("light"),
    "",
  ].join("\n");
}

export function renderBoardStylesheets(): readonly BoardStylesheet[] {
  return SHEETS.map((sheet) => ({ path: sheet.path, content: renderSheet(sheet) }));
}
