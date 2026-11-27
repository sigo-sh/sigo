/**
 * mode = platform × scheme。六档并排，同名 token 在不同 mode 取不同值。
 *
 * 画板本来就分三族：Desk / Web（Linear 式）、iOS（iOS 27）、Android（Material 3）。
 * web 档同时服务 desktop（Electron 渲染 web）；mobile 生成器给 ios 和 android 各出一份调色板，
 * `ThemeProvider` 按 `Platform.OS` 选用。组件不再判断平台，平台差异只写在 mode 值里。
 */
export const PLATFORMS = ["web", "ios", "android"] as const;
export type Platform = (typeof PLATFORMS)[number];

export const SCHEMES = ["dark", "light"] as const;
export type Scheme = (typeof SCHEMES)[number];

export const MODES = [
  "web-dark",
  "web-light",
  "ios-dark",
  "ios-light",
  "android-dark",
  "android-light",
] as const;
export type Mode = (typeof MODES)[number];

export function isMode(value: string): value is Mode {
  return (MODES as readonly string[]).includes(value);
}

export function modeOf(platform: Platform, scheme: Scheme): Mode {
  return `${platform}-${scheme}`;
}

export function platformOf(mode: Mode): Platform {
  return mode.slice(0, mode.indexOf("-")) as Platform;
}

/**
 * 该 mode 下这个壳没有这个槽。必须写理由，不能靠漏写 key 表达。
 * web 生成 CSS 时跳过；mobile 生成调色板时跳过。
 */
export interface Absent {
  readonly absent: string;
}

export function absent(reason: string): Absent {
  return { absent: reason };
}

export type TokenValue = string | Absent;

/** 六档必须齐全：少写任何一个 mode，tsc 报错。 */
export type ModeValues = Readonly<Record<Mode, TokenValue>>;

export function isAbsent(value: TokenValue): value is Absent {
  return typeof value === "object" && "absent" in value;
}

/** 某档的字面量；absent 返回 undefined（该壳不产出这个槽）。 */
export function resolveTokenValue(value: TokenValue): string | undefined {
  return isAbsent(value) ? undefined : value;
}
