import { KeyEncoderOption } from "ghostty-web";
import type { KeyEncoder } from "ghostty-web";

import type { TerminalKeyEvent } from "../view-api.ts";

// 非组合按键 → 终端字节，经 Ghostty 按键编码器（ADR-0013）。
// 坑：ghostty-web 0.4.0 的 d.ts 声明了 `Key`、`Mods`、`KeyAction` 枚举，但运行时 bundle 没导出它们
// （只导出 KeyEncoderOption），所以这里按 d.ts 的数值自建对照表。

/** KeyboardEvent.code → Ghostty Key（数值同 ghostty-web d.ts 的 `enum Key`）。 */
const KEY_BY_CODE: Readonly<Record<string, number>> = {
  KeyA: 20,
  KeyB: 21,
  KeyC: 22,
  KeyD: 23,
  KeyE: 24,
  KeyF: 25,
  KeyG: 26,
  KeyH: 27,
  KeyI: 28,
  KeyJ: 29,
  KeyK: 30,
  KeyL: 31,
  KeyM: 32,
  KeyN: 33,
  KeyO: 34,
  KeyP: 35,
  KeyQ: 36,
  KeyR: 37,
  KeyS: 38,
  KeyT: 39,
  KeyU: 40,
  KeyV: 41,
  KeyW: 42,
  KeyX: 43,
  KeyY: 44,
  KeyZ: 45,
  Digit1: 7,
  Digit2: 8,
  Digit3: 9,
  Digit4: 10,
  Digit5: 11,
  Digit6: 12,
  Digit7: 13,
  Digit8: 14,
  Digit9: 15,
  Digit0: 6,
  Enter: 58,
  Escape: 120,
  Backspace: 53,
  Tab: 64,
  Space: 63,
  Minus: 46,
  Equal: 16,
  BracketLeft: 3,
  BracketRight: 4,
  Backslash: 2,
  Semicolon: 49,
  Quote: 48,
  Backquote: 1,
  Comma: 5,
  Period: 47,
  Slash: 50,
  CapsLock: 54,
  F1: 121,
  F2: 122,
  F3: 123,
  F4: 124,
  F5: 125,
  F6: 126,
  F7: 127,
  F8: 128,
  F9: 129,
  F10: 130,
  F11: 131,
  F12: 132,
  PrintScreen: 147,
  ScrollLock: 148,
  Pause: 149,
  Insert: 72,
  Home: 71,
  PageUp: 74,
  Delete: 68,
  End: 69,
  PageDown: 73,
  ArrowRight: 77,
  ArrowLeft: 76,
  ArrowDown: 75,
  ArrowUp: 78,
  NumLock: 79,
  NumpadDivide: 96,
  NumpadMultiply: 104,
  NumpadSubtract: 107,
  NumpadAdd: 90,
  NumpadEnter: 97,
  Numpad1: 81,
  Numpad2: 82,
  Numpad3: 83,
  Numpad4: 84,
  Numpad5: 85,
  Numpad6: 86,
  Numpad7: 87,
  Numpad8: 88,
  Numpad9: 89,
  Numpad0: 80,
  NumpadDecimal: 95,
  IntlBackslash: 17,
  ContextMenu: 55,
  F13: 133,
  F14: 134,
  F15: 135,
  F16: 136,
  F17: 137,
  F18: 138,
  F19: 139,
  F20: 140,
  F21: 141,
  F22: 142,
  F23: 143,
  F24: 144,
};

const MODS = { shift: 1, ctrl: 2, alt: 4, super: 8 } as const;
const KEY_ACTION_PRESS = 1;

/** 编码时要读的终端模式（DEC 私有模式号）。 */
export interface TerminalModes {
  /** DECCKM（模式 1）：方向键发 SS3（ESC O A）而不是 CSI（ESC [ A）。 */
  applicationCursor: boolean;
  /** DECKPAM（模式 66）：小键盘发应用序列。 */
  applicationKeypad: boolean;
}

function modsOf(event: KeyboardEvent): number {
  let mods = 0;
  if (event.shiftKey) mods |= MODS.shift;
  if (event.ctrlKey) mods |= MODS.ctrl;
  if (event.altKey) mods |= MODS.alt;
  if (event.metaKey) mods |= MODS.super;
  return mods;
}

/** 无 Ctrl / Alt / Meta 的单字符按键：直接发字符本身（含 Shift 后的大写与符号）。 */
function isPrintable(event: KeyboardEvent): boolean {
  if (event.ctrlKey || event.altKey || event.metaKey) return false;
  const { key } = event;
  // 单个码点：BMP 字符长 1，补充平面字符（代理对）长 2。
  return key.length === 1 || (key.length === 2 && (key.codePointAt(0) ?? 0) > 0xffff);
}

/**
 * 交给浏览器或宿主的按键：⌘ 组合（工作台快捷键、⌘C/⌘V 复制粘贴）与 Ctrl+V
 * （Windows/Linux 粘贴，交给 paste 事件）。返回 null 表示视图不处理。
 */
function isHostKey(event: KeyboardEvent): boolean {
  if (event.metaKey) return true;
  return event.ctrlKey && !event.altKey && event.code === "KeyV";
}

/** 语义化按键的修饰键位（与 libghostty-vt `GhosttyMods` 同值）。 */
const SEMANTIC_MODS = { capsLock: 16, numLock: 32 } as const;

function semanticMods(event: KeyboardEvent): number {
  let mods = modsOf(event);
  if (event.getModifierState("CapsLock")) mods |= SEMANTIC_MODS.capsLock;
  if (event.getModifierState("NumLock")) mods |= SEMANTIC_MODS.numLock;
  return mods;
}

/** 单个码点的 key（BMP 长 1，补充平面长 2）。 */
function singleCodepoint(key: string): number | undefined {
  const codepoint = key.codePointAt(0);
  if (codepoint === undefined) return undefined;
  return key.length === (codepoint > 0xffff ? 2 : 1) ? codepoint : undefined;
}

/**
 * 不按 Shift 时这个键的码点（kitty 协议用）。只在从 `key` 看得出时给：没按 Alt（macOS 的 Option 会改字），
 * 且没按 Shift 或是字母（Shift 后的大写取小写）。其余（如 Shift+1 的 `!`）交给 Host 按美式布局补。
 */
function unshiftedOf(event: KeyboardEvent): number | undefined {
  if (event.altKey) return undefined;
  const codepoint = singleCodepoint(event.key);
  if (codepoint === undefined) return undefined;
  const lower = event.key.toLowerCase();
  if (event.shiftKey && lower === event.key) return undefined;
  return lower.codePointAt(0);
}

/**
 * 把一次 keydown（或 keyup）换成语义化按键（SIGO-186，由终端 Host 编码）；视图不处理时返回 null。
 * 处理范围与 {@link encodeKey} 一致：⌘ 组合与 Ctrl+V 留给宿主；可打印字符（无 Ctrl/Alt/⌘）带上文字；
 * 其余只认对照表里的物理键（单按修饰键不算），文字与改造前编码器的取法相同（ASCII 取小写）。
 */
export function keyEventOf(
  event: KeyboardEvent,
  action: TerminalKeyEvent["action"],
): TerminalKeyEvent | null {
  if (isHostKey(event)) return null;
  const code = event.code || "Unidentified";
  const mods = semanticMods(event);
  if (action === "release") return KEY_BY_CODE[code] === undefined ? null : { action, code, mods };
  let text: string | undefined;
  if (isPrintable(event)) text = event.key;
  else if (KEY_BY_CODE[code] === undefined) return null;
  else if (event.key.length === 1 && event.key.charCodeAt(0) < 128) text = event.key.toLowerCase();
  const unshifted = text === undefined ? undefined : unshiftedOf(event);
  return {
    action,
    code,
    mods,
    ...(text !== undefined && { text }),
    ...(unshifted !== undefined && { unshifted }),
  };
}

/** 把一次 keydown 编码成要送给程序的字节；视图不处理时返回 null。 */
export function encodeKey(
  encoder: KeyEncoder,
  modes: TerminalModes,
  event: KeyboardEvent,
): string | null {
  if (isHostKey(event)) return null;
  if (isPrintable(event)) return event.key;
  const key = KEY_BY_CODE[event.code];
  if (key === undefined) return null;
  encoder.setOption(KeyEncoderOption.CURSOR_KEY_APPLICATION, modes.applicationCursor);
  encoder.setOption(KeyEncoderOption.KEYPAD_KEY_APPLICATION, modes.applicationKeypad);
  const ascii = event.key.length === 1 && event.key.charCodeAt(0) < 128;
  const bytes = encoder.encode({
    // oxlint-disable-next-line typescript/no-unsafe-enum-assignment -- ghostty-web 运行时没导出 Key/Mods/KeyAction 枚举，只能传同值数字
    action: KEY_ACTION_PRESS,
    // oxlint-disable-next-line typescript/no-unsafe-enum-assignment -- ghostty-web 运行时没导出 Key/Mods/KeyAction 枚举，只能传同值数字
    key,
    // oxlint-disable-next-line typescript/no-unsafe-enum-assignment -- ghostty-web 运行时没导出 Key/Mods/KeyAction 枚举，只能传同值数字
    mods: modsOf(event),
    ...(ascii && { utf8: event.key.toLowerCase() }),
  });
  if (bytes.length === 0) return null;
  return new TextDecoder().decode(bytes);
}
