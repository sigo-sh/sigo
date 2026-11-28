import { terminalPalette, terminalPaletteName, type TerminalPalette } from "@sigo/design-tokens";
import type { TerminalTheme } from "@sigo/terminal-view";

import {
  readAppearance,
  resolvedTheme,
  type Appearance,
  type ResolvedTheme,
  type TerminalFont,
} from "./appearance.ts";

// 终端外观（DeskAppearance「终端」分节）落到终端视图（@sigo/terminal-view）：字体族、配色。
// 字号直接取偏好里的数字，不需要换算。

interface TerminalFontOption {
  value: TerminalFont;
  label: string;
  /** 本机字体的 CSS 字体名；随包字体（JetBrains Mono）为 undefined。 */
  local?: string;
}

export const TERMINAL_FONTS: readonly TerminalFontOption[] = [
  { value: "jetbrains-mono", label: "JetBrains Mono" },
  { value: "sf-mono", label: "SF Mono", local: "SF Mono" },
  // 商业字体，不随包。
  { value: "berkeley-mono", label: "Berkeley Mono", local: "Berkeley Mono" },
];

function rootFontMono() {
  return (
    getComputedStyle(document.documentElement).getPropertyValue("--font-mono").trim() || "monospace"
  );
}

/** 终端字体族：本机字体排在 `--font-mono`（随包 JetBrains Mono 起头）之前，缺字时回落。 */
export function terminalFontFamily(font: TerminalFont) {
  const local = TERMINAL_FONTS.find(({ value }) => value === font)?.local;
  return local ? `"${local}", ${rootFontMono()}` : rootFontMono();
}

const installed = new Map<string, boolean>();
const PROBE_TEXT = "mmmmmmmmmmlli1WW@#中";

/**
 * 本机是否装了某个字体。`document.fonts.check` 对没有 @font-face 的本机字体名一律返回 true，
 * 判断不了是否安装，所以改量字宽：按该字体加三种通用回退分别量，任一宽度和纯回退不同就算已装。
 * 没有 OffscreenCanvas（测试环境）时按未安装处理。
 */
export function localFontInstalled(name: string): boolean {
  const known = installed.get(name);
  if (known !== undefined) return known;
  let result = false;
  if (typeof OffscreenCanvas !== "undefined") {
    const context = new OffscreenCanvas(1, 1).getContext("2d");
    if (context) {
      const width = (font: string) => {
        context.font = `72px ${font}`;
        return context.measureText(PROBE_TEXT).width;
      };
      result = ["monospace", "serif", "sans-serif"].some(
        (fallback) => width(`"${name}", ${fallback}`) !== width(fallback),
      );
    }
  }
  installed.set(name, result);
  return result;
}

/** 某个字体选项在本机可不可选：随包字体总可选，本机字体要已安装。 */
export function terminalFontAvailable(font: TerminalFont) {
  const local = TERMINAL_FONTS.find(({ value }) => value === font)?.local;
  return local === undefined || localFontInstalled(local);
}

/** 配色偏好落到的调色板名（主题改变时用来判断要不要重建终端）。 */
export function terminalLook(appearance: Appearance, theme: ResolvedTheme) {
  return terminalPaletteName(appearance.terminalScheme, theme);
}

export function currentTerminalPalette(appearance: Appearance, theme: ResolvedTheme) {
  return terminalPalette(appearance.terminalScheme, theme);
}

/** 调色板转成终端视图的主题；光标同前景色。 */
export function terminalTheme(palette: TerminalPalette): TerminalTheme {
  const [
    black,
    red,
    green,
    yellow,
    blue,
    magenta,
    cyan,
    white,
    brightBlack,
    brightRed,
    brightGreen,
    brightYellow,
    brightBlue,
    brightMagenta,
    brightCyan,
    brightWhite,
  ] = palette.ansi;
  return {
    background: palette.background,
    foreground: palette.foreground,
    cursor: palette.foreground,
    black,
    red,
    green,
    yellow,
    blue,
    magenta,
    cyan,
    white,
    brightBlack,
    brightRed,
    brightGreen,
    brightYellow,
    brightBlue,
    brightMagenta,
    brightCyan,
    brightWhite,
  };
}

/**
 * 终端配色取外观偏好（DeskAppearance「终端 · 配色」）落到的调色板。换配色会清空终端画面，
 * 所以配色或主题变了由 TerminalObserver 重连、按新配色重放输出；字体和字号可以就地改。
 */
export function currentTerminalLook() {
  const appearance = readAppearance();
  const theme = resolvedTheme(appearance.theme);
  return {
    look: terminalLook(appearance, theme),
    theme: terminalTheme(currentTerminalPalette(appearance, theme)),
    fontFamily: terminalFontFamily(appearance.terminalFont),
  };
}
