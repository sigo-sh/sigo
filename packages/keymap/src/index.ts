import { desktopDefaultChords, type DesktopPlatform, type ShortcutId } from "./desktop-defaults.ts";

export {
  DESKTOP_TERMINAL_EXIT,
  matchesTerminalEntry,
  matchesTerminalExit,
  TERMINAL_ENTRY,
  terminalExitLabel,
  WEB_TERMINAL_EXIT_CANDIDATES,
  type WebTerminalExit,
} from "./terminal-focus.ts";
export { isWebHostKey, matchWebShortcut, webKeyboardHost } from "./web-shortcuts.ts";
export {
  DESKTOP_DEFAULTS,
  desktopDefaultChords,
  isShortcutId,
  type DesktopPlatform,
  type ShortcutId,
  type ShortcutScope,
} from "./desktop-defaults.ts";

/** 装配到桌面菜单的现有动作。完整默认目录不代表动作已接通。 */
export const DESKTOP_MENU_ACTIONS = [
  { id: "settings", label: "设置…", menu: "app" },
  { id: "command-palette", label: "命令面板", menu: "view" },
  { id: "toggle-sidebar", label: "收起侧栏", menu: "view" },
  { id: "next-attention", label: "下一个等你处理", menu: "terminal" },
  { id: "new-terminal", label: "新建标签终端", menu: "terminal" },
  { id: "split-right", label: "向右拆分", menu: "terminal" },
  { id: "split-down", label: "向下拆分", menu: "terminal" },
  { id: "close-pane", label: "关闭窗格", menu: "terminal" },
] as const;

export type DesktopMenuAction = (typeof DESKTOP_MENU_ACTIONS)[number]["id"];

export interface KeyPress {
  readonly code: string;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
}

interface DesktopPress extends KeyPress {
  readonly key: string;
  /** 宿主校验的无修饰字符。缺失时仅匹配具名键。 */
  readonly character?: string | undefined;
  readonly isComposing?: boolean;
  readonly altGraph?: boolean;
}

const characterNames: Readonly<Record<string, string>> = {
  Comma: ",",
  Plus: "+",
  Minus: "-",
  Equal: "=",
};

export function desktopLayoutCharacter(key: string): string | undefined {
  // 只折叠默认目录使用的 Latin 字母；调用者提供布局字符，Shift 另行匹配。
  if (/^[A-Z]$/.test(key)) return key.toLowerCase();
  return Array.from(key).length === 1 ? key : undefined;
}

function characterForBinding(name: string) {
  return characterNames[name] ?? desktopLayoutCharacter(name);
}

function matchesChord(chord: string, press: DesktopPress) {
  const parts = chord.split("+");
  const name = parts.pop();
  if (
    !name ||
    press.metaKey !== parts.includes("Meta") ||
    press.ctrlKey !== parts.includes("Ctrl") ||
    press.altKey !== parts.includes("Alt") ||
    press.shiftKey !== parts.includes("Shift")
  )
    return false;
  if (name.startsWith("Numpad"))
    return (
      (press.code === name && press.key === name.slice(6)) ||
      (name === "NumpadAdd" && press.code === name && press.key === "+") ||
      (name === "NumpadSubtract" && press.code === name && press.key === "-")
    );
  const character = characterForBinding(name);
  return character === undefined ? press.key === name : press.character === character;
}

export function resolveDesktopShortcut(
  press: DesktopPress,
  platform: DesktopPlatform,
  available: readonly ShortcutId[],
): ShortcutId | undefined {
  if (press.isComposing || press.altGraph || press.key === "Dead" || press.key === "Process")
    return;
  const matches = available.filter((id) =>
    desktopDefaultChords(id, platform).some((chord) => matchesChord(chord, press)),
  );
  if (matches.length === 1) return matches[0];
}

export function desktopShortcutLayoutConfirmed(
  id: ShortcutId,
  platform: DesktopPlatform,
  characters: ReadonlySet<string>,
): boolean {
  const chord = desktopDefaultChords(id, platform)[0];
  const name = chord?.split("+").at(-1);
  const character = name ? characterForBinding(name) : undefined;
  return character === undefined || characters.has(character);
}

export function desktopShortcutLabel(id: ShortcutId, platform: DesktopPlatform): string {
  const chord = desktopDefaultChords(id, platform)[0];
  if (!chord) return "";
  const parts = chord.split("+");
  const name = parts.pop() ?? "";
  const key = characterNames[name] ?? (/^[a-z]$/.test(name) ? name.toUpperCase() : name);
  if (platform !== "macos") return [...parts, key].join("+");
  return [
    parts.includes("Ctrl") ? "⌃" : "",
    parts.includes("Alt") ? "⌥" : "",
    parts.includes("Shift") ? "⇧" : "",
    parts.includes("Meta") ? "⌘" : "",
    key,
  ].join("");
}

export function sidebarActionLabel(collapsed: boolean): string {
  return collapsed ? "展开侧栏" : "收起侧栏";
}

export const keyboardLayoutUnconfirmed = "当前布局无法确认";

export function desktopShortcutHint(
  id: ShortcutId,
  platform: DesktopPlatform,
  confirmed: boolean,
): string {
  const label = desktopShortcutLabel(id, platform);
  return label && !confirmed ? keyboardLayoutUnconfirmed : label;
}
