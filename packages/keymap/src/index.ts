// 工作台快捷键登记表：快捷键只在这里定义。桌面主进程据此建应用菜单并在页面之前截获按键，
// Web 据此在 capture 阶段匹配；不在表里的按键原样交给终端。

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

/** 快捷键所在的应用菜单。`app` 是 macOS 应用菜单（Sigo）。 */
export type ShortcutMenu = "app" | "view" | "terminal";

export type ShortcutId =
  | "settings"
  | "command-palette"
  | "toggle-sidebar"
  | "next-attention"
  | "new-terminal"
  | "split-right"
  | "split-down"
  | "close-pane";

export interface Shortcut {
  readonly id: ShortcutId;
  /** 菜单项与提示里的名字。 */
  readonly label: string;
  /** 物理键位（`KeyboardEvent.code`），不随键盘布局和 Shift 变化。 */
  readonly code: string;
  /** 加速键里的键名（Electron accelerator 语法）。 */
  readonly key: string;
  /** Apple 平台上是否另加 ⇧。 */
  readonly shift: boolean;
  readonly menu: ShortcutMenu;
}

/**
 * 键位表（docs/specs/desktop-workbench-roadmap.md「F0 工作台骨架」）。
 * Apple 平台用 ⌘；其他平台用 Ctrl+Shift，Apple 上带 ⇧ 的再加 Alt——单独的 Ctrl+字母是终端控制字符（Ctrl+J 换行、
 * Ctrl+D EOF、Ctrl+W 删词），不能拿来当快捷键。
 */
export const SHORTCUTS: readonly Shortcut[] = [
  { id: "settings", label: "设置…", code: "Comma", key: ",", shift: false, menu: "app" },
  { id: "command-palette", label: "命令面板", code: "KeyK", key: "K", shift: false, menu: "view" },
  {
    id: "toggle-sidebar",
    label: "收起侧栏",
    code: "Backslash",
    key: "\\",
    shift: false,
    menu: "view",
  },
  {
    id: "next-attention",
    label: "下一个等你处理",
    code: "KeyJ",
    key: "J",
    shift: false,
    menu: "terminal",
  },
  { id: "new-terminal", label: "新建终端", code: "KeyT", key: "T", shift: false, menu: "terminal" },
  { id: "split-right", label: "向右拆分", code: "KeyD", key: "D", shift: false, menu: "terminal" },
  { id: "split-down", label: "向下拆分", code: "KeyD", key: "D", shift: true, menu: "terminal" },
  { id: "close-pane", label: "关闭窗格", code: "KeyW", key: "W", shift: false, menu: "terminal" },
];

/** 按键事件里匹配要用的字段：DOM `KeyboardEvent` 直接可传，Electron 的 `Input` 先换成这个形状。 */
export interface KeyPress {
  readonly code: string;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
  /** 输入法组字中的按键不当快捷键。 */
  readonly isComposing?: boolean;
}

export function isShortcutId(value: unknown): value is ShortcutId {
  return SHORTCUTS.some(({ id }) => id === value);
}

export function shortcutById(id: ShortcutId): Shortcut {
  const shortcut = SHORTCUTS.find((entry) => entry.id === id);
  if (!shortcut) throw new Error(`Unknown shortcut ${id}.`);
  return shortcut;
}

function modifiers(shortcut: Shortcut, apple: boolean) {
  return apple
    ? { meta: true, ctrl: false, alt: false, shift: shortcut.shift }
    : { meta: false, ctrl: true, alt: shortcut.shift, shift: true };
}

/** 按下的键对应的登记快捷键；没有登记时为 undefined，调用方应把按键原样交给终端。 */
export function matchShortcut(press: KeyPress, apple: boolean): ShortcutId | undefined {
  if (press.isComposing) return undefined;
  const match = SHORTCUTS.find((shortcut) => {
    if (shortcut.code !== press.code) return false;
    const want = modifiers(shortcut, apple);
    return (
      press.metaKey === want.meta &&
      press.ctrlKey === want.ctrl &&
      press.altKey === want.alt &&
      press.shiftKey === want.shift
    );
  });
  return match?.id;
}

/** Electron 菜单项的 accelerator。 */
export function shortcutAccelerator(shortcut: Shortcut, apple: boolean): string {
  const want = modifiers(shortcut, apple);
  return [
    want.meta && "Command",
    want.ctrl && "Control",
    want.alt && "Alt",
    want.shift && "Shift",
    shortcut.key,
  ]
    .filter(Boolean)
    .join("+");
}

/** 界面提示里的键位文字：Apple 按系统顺序写符号（⇧⌘D），其他平台写 Ctrl+Shift+D。 */
export function shortcutLabel(shortcut: Shortcut, apple: boolean): string {
  const want = modifiers(shortcut, apple);
  if (apple) return `${want.shift ? "⇧" : ""}⌘${shortcut.key}`;
  return [want.ctrl && "Ctrl", want.alt && "Alt", want.shift && "Shift", shortcut.key]
    .filter(Boolean)
    .join("+");
}
