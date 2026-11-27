import { TERMINAL_SCHEME_NAMES } from "@sigo/design-tokens";
import { useSyncExternalStore } from "react";
import { z } from "zod";

// 外观偏好（DeskAppearance 画板）：主题、密度、侧栏已完成折叠，以及终端字体、字号、配色。
// 存在本机 localStorage，
// 写到根元素上：主题解析成 `.dark` class（token 的 dark mode 作用域），密度写 `data-density`
// （token 的 `[data-density="compact"]` 作用域）。默认跟随系统、舒适、折叠；终端默认
// JetBrains Mono、13px、配色跟随主题。终端三项只由终端视图读取，不写根元素。
// `public/appearance-boot.js` 在 bundle 之前按同一规则预置根元素，改这里的键名或规则时同步改它。

const STORAGE_KEY = "sigo:appearance";

export const themePreferenceSchema = z.enum(["system", "dark", "light"]);
export const densitySchema = z.enum(["comfortable", "compact"]);
/** 终端字体：JetBrains Mono 随包；SF Mono、Berkeley Mono 只在本机已安装时可选。 */
export const terminalFontSchema = z.enum(["jetbrains-mono", "sf-mono", "berkeley-mono"]);
export const terminalSchemeSchema = z.enum(TERMINAL_SCHEME_NAMES);
/** 终端字号范围（px）。 */
export const TERMINAL_FONT_SIZE = { min: 10, max: 20, default: 13 } as const;
export const terminalFontSizeSchema = z
  .number()
  .int()
  .min(TERMINAL_FONT_SIZE.min)
  .max(TERMINAL_FONT_SIZE.max);

const appearanceSchema = z.object({
  theme: themePreferenceSchema.catch("system"),
  density: densitySchema.catch("comfortable"),
  doneFolded: z.boolean().catch(true),
  terminalFont: terminalFontSchema.catch("jetbrains-mono"),
  terminalFontSize: terminalFontSizeSchema.catch(TERMINAL_FONT_SIZE.default),
  terminalScheme: terminalSchemeSchema.catch("theme"),
});

export type Appearance = z.infer<typeof appearanceSchema>;
export type ThemePreference = z.infer<typeof themePreferenceSchema>;
export type Density = z.infer<typeof densitySchema>;
export type TerminalFont = z.infer<typeof terminalFontSchema>;
export type TerminalSchemePreference = z.infer<typeof terminalSchemeSchema>;
/** 主题偏好解析后的实际深浅色。 */
export type ResolvedTheme = "dark" | "light";

const DEFAULT_APPEARANCE: Appearance = {
  theme: "system",
  density: "comfortable",
  doneFolded: true,
  terminalFont: "jetbrains-mono",
  terminalFontSize: TERMINAL_FONT_SIZE.default,
  terminalScheme: "theme",
};

function parseStored(stored: string | null): Appearance {
  if (stored === null) return DEFAULT_APPEARANCE;
  try {
    const parsed = appearanceSchema.safeParse(JSON.parse(stored));
    return parsed.success ? parsed.data : DEFAULT_APPEARANCE;
  } catch {
    // 存储内容不是 JSON：按默认外观显示，下次保存时覆盖。
    return DEFAULT_APPEARANCE;
  }
}

function readStored(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    // 存储不可用（隐私模式等）：只在本页内生效。
    return null;
  }
}

let snapshot: { stored: string | null; value: Appearance } | undefined;
let memory: Appearance | undefined;

/** 当前外观偏好；同一份存储内容返回同一个对象（useSyncExternalStore 要求快照稳定）。 */
export function readAppearance(): Appearance {
  if (memory) return memory;
  const stored = readStored();
  if (snapshot?.stored !== stored) snapshot = { stored, value: parseStored(stored) };
  return snapshot.value;
}

const listeners = new Set<() => void>();

/** 系统深浅色查询；用到时再读，导入本模块不要求 DOM 环境。 */
function darkQuery(): MediaQueryList | undefined {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return undefined;
  return window.matchMedia("(prefers-color-scheme: dark)");
}

/** 主题偏好解析成实际的深浅色。 */
export function resolvedTheme(theme: ThemePreference = readAppearance().theme): ResolvedTheme {
  if (theme !== "system") return theme;
  return darkQuery()?.matches === false ? "light" : "dark";
}

/** 把外观写到根元素：`.dark` 与 `data-density`。 */
export function applyAppearance(root: HTMLElement = document.documentElement) {
  const { density } = readAppearance();
  root.classList.toggle("dark", resolvedTheme() === "dark");
  if (density === "compact") root.dataset.density = "compact";
  else delete root.dataset.density;
}

function notify() {
  applyAppearance();
  for (const listener of listeners) listener();
}

export function saveAppearance(change: Partial<Appearance>) {
  const next = { ...readAppearance(), ...change };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    memory = undefined;
  } catch {
    // 存储不可用：本页内照常生效，重开后回到默认。
    memory = next;
  }
  notify();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

let stopAppearance: (() => void) | undefined;

function onStorage(event: StorageEvent) {
  if (event.key === STORAGE_KEY) notify();
}

/**
 * 启动时调用：先把外观写到根元素，再跟随系统深浅色和别的窗口（桌面设置页与工作台同源）
 * 改的外观。重复调用不叠加监听，返回同一个回收函数。
 */
export function startAppearance(): () => void {
  applyAppearance();
  if (stopAppearance) return stopAppearance;
  const query = darkQuery();
  window.addEventListener("storage", onStorage);
  query?.addEventListener("change", notify);
  const stop = () => {
    window.removeEventListener("storage", onStorage);
    query?.removeEventListener("change", notify);
    if (stopAppearance === stop) stopAppearance = undefined;
  };
  stopAppearance = stop;
  return stop;
}

export function useAppearance(): Appearance {
  return useSyncExternalStore(subscribe, readAppearance);
}

/** 实际生效的深浅色（跟随系统时随系统变化）。 */
export function useResolvedTheme(): ResolvedTheme {
  return useSyncExternalStore(subscribe, () => resolvedTheme(readAppearance().theme));
}
