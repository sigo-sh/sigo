import type { BrowserWindowConstructorOptions, TitleBarOverlayOptions } from "electron";

import { COLOR_TOKENS, modeOf, parseColor, resolveTokenValue } from "@sigla/design-tokens";
import {
  DESKTOP_TITLE_BAR_HEIGHT,
  DESKTOP_TRAFFIC_LIGHT_POSITION,
  type DesktopColorScheme,
} from "@sigla/desktop-bridge";

/** 渲染层上报前的兜底主题 = web 首访默认主题（`platform/theme` 的 `DEFAULT_THEME`）。 */
export const INITIAL_COLOR_SCHEME: DesktopColorScheme = "dark";

export function isColorScheme(value: unknown): value is DesktopColorScheme {
  return value === "dark" || value === "light";
}

type TitleBarWindowOptions = Pick<
  BrowserWindowConstructorOptions,
  "titleBarStyle" | "trafficLightPosition" | "titleBarOverlay"
>;

/**
 * 页头即标题栏（ADR-0210 §6）：
 * - macOS `hiddenInset`：红绿灯嵌进侧栏顶部行（位置见 desktop-bridge 常量），web 不另留白。
 * - Windows `titleBarOverlay`（不保留原生标题栏）：与 macOS 同一套页头即标题栏的布局，
 *   省下原生标题栏的约 32px 纵向空间；控制按钮底色 / 符号色跟随渲染层主题，见 `titleBarOverlayColors`。
 */
export function titleBarWindowOptions(
  platform: NodeJS.Platform,
  scheme: DesktopColorScheme,
): TitleBarWindowOptions {
  if (platform === "darwin")
    return {
      titleBarStyle: "hiddenInset",
      trafficLightPosition: DESKTOP_TRAFFIC_LIGHT_POSITION,
    };
  return { titleBarStyle: "hidden", titleBarOverlay: titleBarOverlayColors(scheme) };
}

/**
 * Windows 控制按钮配色 = 页头的 `bg-card` / `text-foreground`，从 design token 单一来源求值
 *（ADR-0184），不在壳里另抄一份色值。token 是 oklch 字面量，Electron 只认 hex / rgb，故落成 hex。
 */
export function titleBarOverlayColors(scheme: DesktopColorScheme): TitleBarOverlayOptions {
  return {
    color: tokenHex("card", scheme),
    symbolColor: tokenHex("foreground", scheme),
    height: DESKTOP_TITLE_BAR_HEIGHT,
  };
}

type TokenName = keyof typeof COLOR_TOKENS;

const isTokenName = (name: string): name is TokenName => Object.hasOwn(COLOR_TOKENS, name);

/** 某 token 在 web 该档的字面量；标题栏用到的都是静态色，碰到跟随交易配色（trade 槽）的直接抛。 */
function tokenLiteral(name: string, scheme: DesktopColorScheme): string {
  const raw = isTokenName(name)
    ? resolveTokenValue(COLOR_TOKENS[name].values[modeOf("web", scheme)], () => {
        throw new Error(`window chrome: token ${name} follows trade settings`);
      })
    : undefined;
  if (raw === undefined) throw new Error(`window chrome: token ${name} has no web-${scheme} value`);
  return raw;
}

function tokenHex(name: TokenName, scheme: DesktopColorScheme): string {
  const { r, g, b } = parseColor(tokenLiteral(name, scheme), (ref) => tokenLiteral(ref, scheme));
  const channel = (value: number) =>
    Math.round(Math.min(1, Math.max(0, value)) * 255)
      .toString(16)
      .padStart(2, "0");
  return `#${channel(r)}${channel(g)}${channel(b)}`;
}
