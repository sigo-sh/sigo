// 本地按键编码（SIGO-187）：浏览器与经中继的电脑还在渲染端编码按键（桌面本机由终端 Host 编码，SIGO-186），
// 这里用纯 TS 实现 xterm 的传统编码，不再依赖 ghostty-web 的 wasm 编码器。只覆盖传统模式（不含 kitty 键盘协议、
// modifyOtherKeys）：程序要这些增强协议时，走 Host 的路径（远程改走 Host 后本文件可删，见 SIGO-189）。
//
// 依据 xterm ctlseqs：功能键带修饰时参数 = 1 + Shift 1 / Alt 2 / Ctrl 4；方向键与 Home/End 在应用光标模式
// （DECCKM）下发 SS3；F1–F4 发 SS3 P–S；Ctrl+字母 = 字母 & 0x1f；Alt 一律前缀 ESC（与 Host 的 macOS
// Option 当 Alt 一致）。

/** 编码时要读的终端模式（DEC 私有模式号）。 */
export interface TerminalModes {
  /** DECCKM（模式 1）：方向键发 SS3（ESC O A）而不是 CSI（ESC [ A）。 */
  readonly applicationCursor: boolean;
  /** DECKPAM（模式 66）：小键盘发应用序列。 */
  readonly applicationKeypad: boolean;
}

const ESC = "\x1b";
const CSI = `${ESC}[`;
const SS3 = `${ESC}O`;

/** 方向键与 Home/End：末字母。 */
const CURSOR_KEYS: Readonly<Record<string, string>> = {
  ArrowUp: "A",
  ArrowDown: "B",
  ArrowRight: "C",
  ArrowLeft: "D",
  Home: "H",
  End: "F",
};

/** F1–F4：SS3 末字母。 */
const PF_KEYS: Readonly<Record<string, string>> = { F1: "P", F2: "Q", F3: "R", F4: "S" };

/** 编辑键、翻页键与 F5–F12：CSI 数字 ~。 */
const TILDE_KEYS: Readonly<Record<string, number>> = {
  Insert: 2,
  Delete: 3,
  PageUp: 5,
  PageDown: 6,
  F5: 15,
  F6: 17,
  F7: 18,
  F8: 19,
  F9: 20,
  F10: 21,
  F11: 23,
  F12: 24,
};

/** 美式布局下物理键不按 / 按 Shift 打出的字（Alt、Ctrl 组合按物理键取字，不受 macOS Option 改字影响）。 */
const US_KEYS: Readonly<Record<string, readonly [string, string]>> = {
  Digit1: ["1", "!"],
  Digit2: ["2", "@"],
  Digit3: ["3", "#"],
  Digit4: ["4", "$"],
  Digit5: ["5", "%"],
  Digit6: ["6", "^"],
  Digit7: ["7", "&"],
  Digit8: ["8", "*"],
  Digit9: ["9", "("],
  Digit0: ["0", ")"],
  Minus: ["-", "_"],
  Equal: ["=", "+"],
  BracketLeft: ["[", "{"],
  BracketRight: ["]", "}"],
  Backslash: ["\\", "|"],
  Semicolon: [";", ":"],
  Quote: ["'", '"'],
  Backquote: ["`", "~"],
  Comma: [",", "<"],
  Period: [".", ">"],
  Slash: ["/", "?"],
  Space: [" ", " "],
};

/** Ctrl 组合的控制字符（xterm）：字母之外的几个惯用键位。 */
const CTRL_SYMBOLS: Readonly<Record<string, number>> = {
  " ": 0,
  "@": 0,
  "2": 0,
  "[": 0x1b,
  "3": 0x1b,
  "\\": 0x1c,
  "4": 0x1c,
  "]": 0x1d,
  "5": 0x1d,
  "^": 0x1e,
  "6": 0x1e,
  _: 0x1f,
  "7": 0x1f,
  "/": 0x1f,
  "-": 0x1f,
  "8": 0x7f,
  "?": 0x7f,
};

/** 功能键的修饰参数：1 + Shift 1 / Alt 2 / Ctrl 4；没有修饰时为 1。 */
function modifierParam(event: KeyboardEvent): number {
  return 1 + (event.shiftKey ? 1 : 0) + (event.altKey ? 2 : 0) + (event.ctrlKey ? 4 : 0);
}

/** 物理键打出的字：字母按 Shift 取大小写，其余按美式布局表；不认识的键返回 undefined。 */
function physicalChar(event: KeyboardEvent): string | undefined {
  const { code } = event;
  if (/^Key[A-Z]$/.test(code)) {
    const letter = code.slice(3);
    return event.shiftKey ? letter : letter.toLowerCase();
  }
  const pair = US_KEYS[code];
  if (pair) return event.shiftKey ? pair[1] : pair[0];
  // 物理键不在表里（非美式布局的额外键位）：按 key 本身，单个 ASCII 字符才算。
  const { key } = event;
  return key.length === 1 && key.charCodeAt(0) < 128 ? key : undefined;
}

/** Ctrl + 字符的控制字符；没有对应时返回字符本身（xterm 传统模式下发原字）。 */
function controlChar(char: string): string {
  const lower = char.toLowerCase();
  if (lower >= "a" && lower <= "z") return String.fromCharCode(lower.charCodeAt(0) & 0x1f);
  const symbol = CTRL_SYMBOLS[char];
  return symbol === undefined ? char : String.fromCharCode(symbol);
}

function withAlt(event: KeyboardEvent, data: string): string {
  return event.altKey ? `${ESC}${data}` : data;
}

/** 功能键（方向、编辑、翻页、F1–F12）：没认出时返回 undefined。 */
function functionKey(event: KeyboardEvent, modes: TerminalModes): string | undefined {
  const param = modifierParam(event);
  const cursor = CURSOR_KEYS[event.code];
  if (cursor) {
    if (param > 1) return `${CSI}1;${param}${cursor}`;
    return `${modes.applicationCursor ? SS3 : CSI}${cursor}`;
  }
  const pf = PF_KEYS[event.code];
  if (pf) return param > 1 ? `${CSI}1;${param}${pf}` : `${SS3}${pf}`;
  const tilde = TILDE_KEYS[event.code];
  if (tilde !== undefined) return param > 1 ? `${CSI}${tilde};${param}~` : `${CSI}${tilde}~`;
  return undefined;
}

/** 回车、Tab、Esc、退格这类 C0 键：没认出时返回 undefined。 */
function controlKey(event: KeyboardEvent, modes: TerminalModes): string | undefined {
  switch (event.code) {
    case "Enter":
      return withAlt(event, "\r");
    case "NumpadEnter":
      return modes.applicationKeypad ? `${SS3}M` : withAlt(event, "\r");
    case "Tab":
      return event.shiftKey ? `${CSI}Z` : withAlt(event, "\t");
    case "Escape":
      return withAlt(event, ESC);
    case "Backspace":
      return withAlt(event, event.ctrlKey ? "\b" : "\x7f");
    default:
      return undefined;
  }
}

/**
 * 编码一次按下（不含宿主保留的按键与可打印字符，调用方先排除）：功能键、C0 键、Ctrl / Alt 组合。
 * 没有对应编码时返回 null（单按修饰键、未知键）。
 */
export function encodeLegacyKey(event: KeyboardEvent, modes: TerminalModes): string | null {
  const special = functionKey(event, modes) ?? controlKey(event, modes);
  if (special !== undefined) return special;
  if (!event.ctrlKey && !event.altKey) return null;
  const char = physicalChar(event);
  if (char === undefined) return null;
  return withAlt(event, event.ctrlKey ? controlChar(char) : char);
}
