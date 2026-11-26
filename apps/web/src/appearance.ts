import { useSyncExternalStore } from "react";
import { z } from "zod";

// 外观偏好（DeskAppearance 画板）：主题、密度、侧栏已完成折叠。存在本机 localStorage，
// 写到根元素上：主题解析成 `.dark` class（token 的 dark mode 作用域），密度写 `data-density`
// （token 的 `[data-density="compact"]` 作用域）。默认跟随系统、舒适、折叠。

const STORAGE_KEY = "sigo:appearance";

const appearanceSchema = z.object({
  theme: z.enum(["system", "dark", "light"]).catch("system"),
  density: z.enum(["comfortable", "compact"]).catch("comfortable"),
  doneFolded: z.boolean().catch(true),
});

export type Appearance = z.infer<typeof appearanceSchema>;
export type ThemePreference = Appearance["theme"];
export type Density = Appearance["density"];

const DEFAULT_APPEARANCE: Appearance = {
  theme: "system",
  density: "comfortable",
  doneFolded: true,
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
const darkQuery =
  typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-color-scheme: dark)")
    : undefined;

/** 主题偏好解析成实际的深浅色。 */
export function resolvedTheme(theme: ThemePreference = readAppearance().theme): "dark" | "light" {
  if (theme !== "system") return theme;
  return darkQuery?.matches === false ? "light" : "dark";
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

/**
 * 启动时调用一次：先把外观写到根元素，再跟随系统深浅色和别的窗口（桌面设置页与工作台同源）
 * 改的外观。
 */
export function startAppearance() {
  applyAppearance();
  window.addEventListener("storage", (event) => {
    if (event.key === STORAGE_KEY) notify();
  });
  darkQuery?.addEventListener("change", notify);
}

export function useAppearance(): Appearance {
  return useSyncExternalStore(subscribe, readAppearance);
}

/** 实际生效的深浅色（跟随系统时随系统变化）。 */
export function useResolvedTheme(): "dark" | "light" {
  return useSyncExternalStore(subscribe, () => resolvedTheme(readAppearance().theme));
}
