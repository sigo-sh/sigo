// 桌面终端配色四档（DeskAppearance）：三套固定调色板加「跟随主题」。
import { TERMINAL_SCHEMES, type TerminalPalette } from "./primitives.ts";

/** 终端配色偏好：Sigo、高对比、纸张、跟随主题。 */
export const TERMINAL_SCHEME_NAMES = ["sigo", "contrast", "paper", "theme"] as const;
export type TerminalScheme = (typeof TERMINAL_SCHEME_NAMES)[number];

/** 落到调色板的配色：「跟随主题」深色用 Sigo、浅色用纸张。 */
export type TerminalPaletteName = keyof typeof TERMINAL_SCHEMES;

export function terminalPaletteName(
  scheme: TerminalScheme,
  theme: "dark" | "light",
): TerminalPaletteName {
  if (scheme !== "theme") return scheme;
  return theme === "dark" ? "sigo" : "paper";
}

export function terminalPalette(scheme: TerminalScheme, theme: "dark" | "light"): TerminalPalette {
  return TERMINAL_SCHEMES[terminalPaletteName(scheme, theme)];
}
