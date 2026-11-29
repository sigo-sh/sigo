// 手机终端按键栏的键位与字节编码（IOSTerminal 画板、决策 0015）。
//
// 画板第 1 页只画了 esc / ctrl / alt / tab / ⇧tab；本批按「3 页 · 18 键」补出控制键与符号页。
// 每页 5 个键面 + 方向控制，共 18 个位置。按键只送现有终端能接收的字节：控制字符、CSI 方向键
// 和普通 UTF-8 可见字符；不新增协议，也不在本地模拟 TUI 状态。
//
// 修饰键是一次性锁：点一下 Ctrl / Alt 变亮，按下一个键时生效并自动松开；再点一下取消。

export type TerminalModifier = "ctrl" | "alt";
export type TerminalArrowDirection = "up" | "down" | "left" | "right";

export interface TerminalKeyDefinition {
  readonly id: string;
  /** 键面字形。 */
  readonly glyph: string;
  /** 读屏名；字形读不清时写动作。 */
  readonly label: string;
  /** 基础字节；修饰键自身为空。 */
  readonly bytes: readonly number[];
  /** 修饰键：只切换锁定态，不直接发送字节。 */
  readonly modifier?: TerminalModifier;
  /** 按住可重复发送（退格）。 */
  readonly repeat?: boolean;
  /** 基础字节已经带 Ctrl（⌃C 这类组合键），Ctrl 锁不再重复处理。 */
  readonly control?: boolean;
}

export interface TerminalKeyPage {
  readonly id: string;
  readonly keys: readonly TerminalKeyDefinition[];
}

const ESC = 0x1b;
const LEFT_BRACKET = 0x5b;
const SEMICOLON = 0x3b;

/** 第 1 页按画板；第 2 页常用控制组合；第 3 页 shell / TUI 常用符号。 */
export const TERMINAL_KEY_PAGES: readonly TerminalKeyPage[] = [
  {
    id: "common",
    keys: [
      { id: "escape", glyph: "esc", label: "发送 esc", bytes: [ESC] },
      { id: "control", glyph: "ctrl", label: "Ctrl 修饰键", bytes: [], modifier: "ctrl" },
      { id: "alternate", glyph: "alt", label: "Alt 修饰键", bytes: [], modifier: "alt" },
      { id: "tab", glyph: "tab", label: "发送 Tab", bytes: [0x09] },
      { id: "shift-tab", glyph: "⇧tab", label: "发送 Shift Tab", bytes: [ESC, LEFT_BRACKET, 0x5a] },
      { id: "backspace", glyph: "del", label: "发送退格", bytes: [0x7f], repeat: true },
    ],
  },
  {
    id: "control",
    keys: [
      { id: "ctrl-c", glyph: "⌃C", label: "发送 Control C", bytes: [0x03], control: true },
      { id: "ctrl-d", glyph: "⌃D", label: "发送 Control D", bytes: [0x04], control: true },
      { id: "ctrl-z", glyph: "⌃Z", label: "发送 Control Z", bytes: [0x1a], control: true },
      { id: "ctrl-l", glyph: "⌃L", label: "发送 Control L", bytes: [0x0c], control: true },
      { id: "ctrl-r", glyph: "⌃R", label: "发送 Control R", bytes: [0x12], control: true },
      { id: "ctrl-u", glyph: "⌃U", label: "发送 Control U", bytes: [0x15], control: true },
    ],
  },
  {
    id: "symbols",
    keys: [
      { id: "pipe", glyph: "|", label: "发送 |", bytes: [0x7c] },
      { id: "tilde", glyph: "~", label: "发送 ~", bytes: [0x7e] },
      { id: "slash", glyph: "/", label: "发送 /", bytes: [0x2f] },
      { id: "dash", glyph: "-", label: "发送 -", bytes: [0x2d] },
      { id: "underscore", glyph: "_", label: "发送 _", bytes: [0x5f] },
      { id: "backslash", glyph: "\\", label: "发送 \\", bytes: [0x5c] },
    ],
  },
];

/** 方向键是固定控制，不在三页键面里重复画；每页都保留同一个入口。 */
export const TERMINAL_ARROW_DEFAULTS = ["up", "down", "left", "right"] as const;

/** 右侧独立回车：普通回车送 CR；Alt 锁生效时按惯例加 ESC 前缀。 */
export const TERMINAL_ENTER_KEY: TerminalKeyDefinition = {
  id: "enter",
  glyph: "⏎",
  label: "回车",
  bytes: [0x0d],
};

export interface TerminalModifiers {
  readonly ctrl: boolean;
  readonly alt: boolean;
}

/**
 * 键面 → 实际送出的字节。
 *
 * - Alt 按终端惯例加 ESC 前缀（`ESC + 键`）。
 * - Ctrl 对退格送 BS（0x08），对已带 Ctrl 的组合键和 Esc / Tab / Enter 不重复处理；符号没有通用控制码，
 *   保持原字节。
 * - 修饰键自身不产生字节。
 */
export function encodeTerminalKey(
  key: TerminalKeyDefinition,
  modifiers: TerminalModifiers,
): readonly number[] {
  if (key.modifier !== undefined) return [];
  const bytes = [...key.bytes];
  if (modifiers.ctrl && !key.control) {
    if (key.id === "backspace" && bytes.length === 1) bytes[0] = 0x08;
  }
  return modifiers.alt ? [ESC, ...bytes] : bytes;
}

/**
 * 方向键 → CSI 序列。普通方向是 `ESC [ A/B/C/D`；带修饰走 xterm 的 `ESC [ 1 ; 5 A`
 * 形式（5 Ctrl、3 Alt、7 Ctrl+Alt）。
 */
export function encodeTerminalArrow(
  direction: TerminalArrowDirection,
  modifiers: TerminalModifiers,
): readonly number[] {
  const final = { up: 0x41, down: 0x42, right: 0x43, left: 0x44 }[direction];
  const modifier = modifiers.ctrl && modifiers.alt ? 7 : modifiers.ctrl ? 5 : modifiers.alt ? 3 : 0;
  if (modifier === 0) return [ESC, LEFT_BRACKET, final];
  return [ESC, LEFT_BRACKET, 0x31, SEMICOLON, 0x30 + modifier, final];
}

/** 一次按键之后修饰锁的下一个状态：修饰键自己切换，其他键消费掉已锁的修饰。 */
export function nextModifiers(
  key: TerminalKeyDefinition,
  modifiers: TerminalModifiers,
): TerminalModifiers {
  if (key.modifier === "ctrl") return { ...modifiers, ctrl: !modifiers.ctrl };
  if (key.modifier === "alt") return { ...modifiers, alt: !modifiers.alt };
  return { ctrl: false, alt: false };
}
