import type { TerminalKeyEvent, TerminalOptionKey } from "../view-api.ts";

// 非组合按键 → 语义化按键，交给终端 Host 编码（SIGO-186，ADR-0013）。

/** 视图认的物理键（KeyboardEvent.code → Ghostty Key 的数值，同 libghostty-vt key/event.h 的顺序；只用来判断认不认这个键）。 */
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
  AltLeft: 51,
  AltRight: 52,
  ControlLeft: 56,
  ControlRight: 57,
  ShiftLeft: 61,
  ShiftRight: 62,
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

export function shortcutMods(event: KeyboardEvent): number {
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
  return event.ctrlKey && !event.altKey && event.key.toLowerCase() === "v";
}

/** 语义化按键的修饰键位（与 libghostty-vt `GhosttyMods` 同值）。 */
const SEMANTIC_MODS = { capsLock: 16, numLock: 32 } as const;

export function terminalKeyMods(event: KeyboardEvent, textChord: boolean): number {
  let mods = shortcutMods(event);
  // Shift 也可能参与 AltGr 或原生 Option 产字。清掉产字用的修饰，让 Host 继续编码文字。
  if (textChord) mods &= ~(MODS.shift | MODS.ctrl | MODS.alt);
  if (event.getModifierState("CapsLock")) mods |= SEMANTIC_MODS.capsLock;
  if (event.getModifierState("NumLock")) mods |= SEMANTIC_MODS.numLock;
  return mods;
}

export function isStandaloneModifier(code: string): boolean {
  return /^(?:Shift|Control|Alt)(?:Left|Right)$/.test(code);
}

/** AltGr 或可疑 Ctrl+Alt 产生的可打印字符总是保留为文本。 */
export function isTerminalTextChord(event: KeyboardEvent): boolean {
  if (event.metaKey) return false;
  if (!(event.getModifierState("AltGraph") || (event.ctrlKey && event.altKey))) return false;
  return isPrintableCharacter(event.key);
}

export function isNativeOptionText(event: KeyboardEvent): boolean {
  return (
    navigator.platform.startsWith("Mac") &&
    event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.getModifierState("AltGraph") &&
    isPrintableCharacter(event.key)
  );
}

function isPrintableCharacter(key: string): boolean {
  const codepoint = singleCodepoint(key);
  return codepoint !== undefined && codepoint >= 32 && (codepoint < 127 || codepoint > 159);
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
 * 把一次 keydown 换成语义化按键（SIGO-186，由终端 Host 编码）；视图不处理时返回 null。
 * ⌘ 组合与 Ctrl+V 留给宿主；可打印字符和产生文字的组合键保留实际字形。
 */
export function keyEventOf(
  event: KeyboardEvent,
  action: "press" | "repeat",
  allowHostKey: boolean,
  textChord: boolean,
  optionKey?: TerminalOptionKey,
): TerminalKeyEvent | null {
  if (event.key === "Dead" || event.key === "Process") return null;
  if (!allowHostKey && isHostKey(event)) return null;
  const code = event.code || "Unidentified";
  const mods = terminalKeyMods(event, textChord);
  if (event.getModifierState("AltGraph") && !textChord) return null;
  if (optionKey) return { action, code, mods, ...optionKey };
  let text: string | undefined;
  if (textChord || isPrintable(event) || isNativeOptionText(event)) text = event.key;
  else if (KEY_BY_CODE[code] === undefined) return null;
  else if (event.key.length === 1 && event.key.charCodeAt(0) < 128) text = event.key;
  const unshifted = textChord
    ? singleCodepoint(event.key)
    : // 物理 KeyV 可能是布局中的其他字符。保留实际码点，免得 Host 按美式位置把它当成 V。
      text === undefined && !allowHostKey && !(event.ctrlKey && code === "KeyV")
      ? undefined
      : unshiftedOf(event);
  return {
    action,
    code,
    mods,
    ...(text !== undefined && { text }),
    ...(unshifted !== undefined && { unshifted }),
  };
}
