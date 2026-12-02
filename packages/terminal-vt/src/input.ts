// 主线程按键编码（ADR-0028，SIGO-285）：输入层在主线程把语义化按键编码成写给程序的字节，模式从屏幕 SAB 读
// （光标键、小键盘应用模式、kitty 键盘标志），不跨线程等待。编码器是 libghostty-vt 的 key encoder（同一份 wasm，
// 主线程另起一个小实例，不挂终端），与终端 Host 原先的编码规则一致（packages/terminal-host 的 input.rs）。
// React-free，只用 WebAssembly。

import { MOUSE_FUNCTIONS, mouseEncoderFor, type MouseEncoder, type MouseExports } from "./mouse.ts";

export type { MouseEncoder, MouseInput, MouseModes } from "./mouse.ts";

/** 一次按键（语义化）：W3C `KeyboardEvent.code`、修饰键位（Shift 1、Ctrl 2、Alt 4、Super 8、CapsLock 16、NumLock 32）、
 * 这次按键打出的文字、不按 Shift 时的码点（0 或缺省 = 按美式布局补）。 */
export interface KeyInput {
  readonly action: "press" | "repeat" | "release";
  readonly code: string;
  readonly mods: number;
  readonly text?: string | undefined;
  readonly unshifted?: number | undefined;
}

/** 编码要看的终端模式（从屏幕 SAB 的 info 读）。 */
export interface KeyModes {
  /** DECCKM（模式 1）。 */
  readonly cursorKeys: boolean;
  /** DECNKM（模式 66）。 */
  readonly keypad: boolean;
  /** 活动屏的 kitty 键盘标志。 */
  readonly kittyFlags: number;
  /** xterm modifyOtherKeys 第 2 级（info.keyFlags）；缺省为关。 */
  readonly modifyOtherKeys2?: boolean;
  /** DEC 1036（Alt 发 ESC 前缀）；缺省为开（Ghostty 默认）。 */
  readonly altEscPrefix?: boolean;
  /** DECBKM（模式 67）：Backspace 发 BS（0x08）；缺省为关（发 DEL）。 */
  readonly backarrow?: boolean;
  /** DEC 1035（NumLock 开时小键盘不走应用模式）；缺省为开（Ghostty 默认）。 */
  readonly ignoreKeypadWithNumlock?: boolean;
}

export interface KeyEncoder {
  /** 按 `modes` 编码一次按键；不产生输出（如传统模式下的松开）时返回空数组。 */
  encode(input: KeyInput, modes: KeyModes): Uint8Array;
}

// W3C code，下标 + 1 = GhosttyKey 枚举值（与锁定提交的 include/ghostty/vt/key/event.h 顺序一致，0 是 Unidentified）。
const KEY_CODES: readonly string[] = [
  "Backquote",
  "Backslash",
  "BracketLeft",
  "BracketRight",
  "Comma",
  "Digit0",
  "Digit1",
  "Digit2",
  "Digit3",
  "Digit4",
  "Digit5",
  "Digit6",
  "Digit7",
  "Digit8",
  "Digit9",
  "Equal",
  "IntlBackslash",
  "IntlRo",
  "IntlYen",
  "KeyA",
  "KeyB",
  "KeyC",
  "KeyD",
  "KeyE",
  "KeyF",
  "KeyG",
  "KeyH",
  "KeyI",
  "KeyJ",
  "KeyK",
  "KeyL",
  "KeyM",
  "KeyN",
  "KeyO",
  "KeyP",
  "KeyQ",
  "KeyR",
  "KeyS",
  "KeyT",
  "KeyU",
  "KeyV",
  "KeyW",
  "KeyX",
  "KeyY",
  "KeyZ",
  "Minus",
  "Period",
  "Quote",
  "Semicolon",
  "Slash",
  "AltLeft",
  "AltRight",
  "Backspace",
  "CapsLock",
  "ContextMenu",
  "ControlLeft",
  "ControlRight",
  "Enter",
  "MetaLeft",
  "MetaRight",
  "ShiftLeft",
  "ShiftRight",
  "Space",
  "Tab",
  "Convert",
  "KanaMode",
  "NonConvert",
  "Delete",
  "End",
  "Help",
  "Home",
  "Insert",
  "PageDown",
  "PageUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "NumLock",
  "Numpad0",
  "Numpad1",
  "Numpad2",
  "Numpad3",
  "Numpad4",
  "Numpad5",
  "Numpad6",
  "Numpad7",
  "Numpad8",
  "Numpad9",
  "NumpadAdd",
  "NumpadBackspace",
  "NumpadClear",
  "NumpadClearEntry",
  "NumpadComma",
  "NumpadDecimal",
  "NumpadDivide",
  "NumpadEnter",
  "NumpadEqual",
  "NumpadMemoryAdd",
  "NumpadMemoryClear",
  "NumpadMemoryRecall",
  "NumpadMemoryStore",
  "NumpadMemorySubtract",
  "NumpadMultiply",
  "NumpadParenLeft",
  "NumpadParenRight",
  "NumpadSubtract",
  "NumpadSeparator",
  "NumpadUp",
  "NumpadDown",
  "NumpadRight",
  "NumpadLeft",
  "NumpadBegin",
  "NumpadHome",
  "NumpadEnd",
  "NumpadInsert",
  "NumpadDelete",
  "NumpadPageUp",
  "NumpadPageDown",
  "Escape",
  "F1",
  "F2",
  "F3",
  "F4",
  "F5",
  "F6",
  "F7",
  "F8",
  "F9",
  "F10",
  "F11",
  "F12",
  "F13",
  "F14",
  "F15",
  "F16",
  "F17",
  "F18",
  "F19",
  "F20",
  "F21",
  "F22",
  "F23",
  "F24",
  "F25",
  "Fn",
  "FnLock",
  "PrintScreen",
  "ScrollLock",
  "Pause",
  "BrowserBack",
  "BrowserFavorites",
  "BrowserForward",
  "BrowserHome",
  "BrowserRefresh",
  "BrowserSearch",
  "BrowserStop",
  "Eject",
  "LaunchApp1",
  "LaunchApp2",
  "LaunchMail",
  "MediaPlayPause",
  "MediaSelect",
  "MediaStop",
  "MediaTrackNext",
  "MediaTrackPrevious",
  "Power",
  "Sleep",
  "AudioVolumeDown",
  "AudioVolumeMute",
  "AudioVolumeUp",
  "WakeUp",
  "Copy",
  "Cut",
  "Paste",
];
const KEYS: ReadonlyMap<string, number> = new Map(
  KEY_CODES.map((code, index) => [code, index + 1]),
);

const US_PUNCTUATION: Readonly<Record<string, string>> = {
  Semicolon: ";",
  Space: " ",
  Quote: "'",
  Comma: ",",
  Backquote: "`",
  Period: ".",
  Slash: "/",
  Minus: "-",
  Equal: "=",
  BracketLeft: "[",
  BracketRight: "]",
  Backslash: "\\",
  Tab: "\t",
};

/** 美式布局下不按 Shift 的码点（与 Ghostty `Key.codepoint()` 同表）；kitty 协议与 Ctrl 组合靠它认出字母键。 */
export function usCodepoint(code: string): number {
  const punctuation = US_PUNCTUATION[code];
  if (punctuation) return punctuation.charCodeAt(0);
  const letter = /^Key([A-Z])$/.exec(code)?.[1];
  if (letter) return letter.toLowerCase().charCodeAt(0);
  const digit = /^(?:Digit|Numpad)([0-9])$/.exec(code)?.[1];
  return digit ? digit.charCodeAt(0) : 0;
}

const OPT = {
  cursorKeyApplication: 0,
  keypadKeyApplication: 1,
  ignoreKeypadWithNumlock: 2,
  altEscPrefix: 3,
  modifyOtherKeys2: 4,
  kittyFlags: 5,
  optionAsAlt: 6,
  backarrow: 7,
} as const;
const ACTIONS = { release: 0, press: 1, repeat: 2 } as const;
const MODS_MASK = 0x3f;
const SCRATCH_BYTES = 256;

interface InputExports extends MouseExports {
  readonly memory: WebAssembly.Memory;
  ghostty_wasm_alloc(len: number): number;
  ghostty_wasm_free(ptr: number, len: number): void;
  ghostty_key_encoder_new(allocator: number, out: number): number;
  ghostty_key_encoder_setopt(encoder: number, option: number, value: number): void;
  ghostty_key_encoder_encode(
    encoder: number,
    event: number,
    buf: number,
    len: number,
    written: number,
  ): number;
  ghostty_key_event_new(allocator: number, out: number): number;
  ghostty_key_event_set_action(event: number, action: number): void;
  ghostty_key_event_set_key(event: number, key: number): void;
  ghostty_key_event_set_mods(event: number, mods: number): void;
  ghostty_key_event_set_consumed_mods(event: number, mods: number): void;
  ghostty_key_event_set_composing(event: number, composing: number): void;
  ghostty_key_event_set_utf8(event: number, ptr: number, len: number): void;
  ghostty_key_event_set_unshifted_codepoint(event: number, codepoint: number): void;
}

const FUNCTIONS = [
  "ghostty_wasm_alloc",
  "ghostty_wasm_free",
  "ghostty_key_encoder_new",
  "ghostty_key_encoder_setopt",
  "ghostty_key_encoder_encode",
  "ghostty_key_event_new",
  "ghostty_key_event_set_action",
  "ghostty_key_event_set_key",
  "ghostty_key_event_set_mods",
  "ghostty_key_event_set_consumed_mods",
  "ghostty_key_event_set_composing",
  "ghostty_key_event_set_utf8",
  "ghostty_key_event_set_unshifted_codepoint",
  ...MOUSE_FUNCTIONS,
] as const;

function bind(raw: WebAssembly.Exports): InputExports {
  if (!(raw["memory"] instanceof WebAssembly.Memory)) throw new Error("wasm 缺少 memory 导出");
  for (const name of FUNCTIONS)
    if (typeof raw[name] !== "function") throw new Error(`wasm 缺少导出 ${name}`);
  // 上面已逐个核对导出存在且为函数；wasm 导出没有运行时签名，只能在此处约定。
  return raw as unknown as InputExports;
}

const textEncoder = new TextEncoder();

/** 主线程的输入编码器：按键与鼠标上报共用一个 wasm 实例。 */
export interface InputEncoders {
  readonly keys: KeyEncoder;
  readonly mouse: MouseEncoder;
}

/** 在主线程起一个只做编码的 wasm 实例（模块由调用方编译，与解析 worker 共用同一份）。 */
export async function createInputEncoders(module: WebAssembly.Module): Promise<InputEncoders> {
  const wasm = bind((await WebAssembly.instantiate(module, {})).exports);
  const slot = wasm.ghostty_wasm_alloc(8);
  return { keys: keyEncoderFor(wasm, slot), mouse: mouseEncoderFor(wasm, slot) };
}

/** 只要按键编码时用（与 {@link createInputEncoders} 同一套规则）。 */
export async function createKeyEncoder(module: WebAssembly.Module): Promise<KeyEncoder> {
  return (await createInputEncoders(module)).keys;
}

function keyEncoderFor(wasm: InputExports, slot: number): KeyEncoder {
  const handle = (create: (out: number) => number) => {
    if (create(slot) !== 0) throw new Error("建不了按键编码器");
    return new DataView(wasm.memory.buffer).getUint32(slot, true);
  };
  const encoder = handle((out) => wasm.ghostty_key_encoder_new(0, out));
  const event = handle((out) => wasm.ghostty_key_event_new(0, out));
  const option = wasm.ghostty_wasm_alloc(4);
  const written = wasm.ghostty_wasm_alloc(4);
  let scratch = wasm.ghostty_wasm_alloc(SCRATCH_BYTES);
  let scratchBytes = SCRATCH_BYTES;

  const setopt = (name: number, value: number, bytes: 1 | 4) => {
    const view = new DataView(wasm.memory.buffer);
    if (bytes === 1) view.setUint8(option, value);
    else view.setInt32(option, value, true);
    wasm.ghostty_key_encoder_setopt(encoder, name, option);
  };

  const ensure = (bytes: number) => {
    if (bytes <= scratchBytes) return;
    wasm.ghostty_wasm_free(scratch, scratchBytes);
    scratchBytes = Math.max(bytes, scratchBytes * 2);
    scratch = wasm.ghostty_wasm_alloc(scratchBytes);
  };

  return {
    encode(input, modes) {
      setopt(OPT.cursorKeyApplication, modes.cursorKeys ? 1 : 0, 1);
      setopt(OPT.keypadKeyApplication, modes.keypad ? 1 : 0, 1);
      setopt(OPT.ignoreKeypadWithNumlock, modes.ignoreKeypadWithNumlock === false ? 0 : 1, 1);
      // DEC 1036 默认开（Ghostty 的模式默认值）。
      setopt(OPT.altEscPrefix, modes.altEscPrefix === false ? 0 : 1, 1);
      setopt(OPT.modifyOtherKeys2, modes.modifyOtherKeys2 ? 1 : 0, 1);
      setopt(OPT.backarrow, modes.backarrow ? 1 : 0, 1);
      setopt(OPT.kittyFlags, modes.kittyFlags & 0xff, 1);
      // Option 当 Alt（与原 Host 一致）：浏览器给的 Option 组合文字不传进来，Alt 一律按 ESC 前缀。
      setopt(OPT.optionAsAlt, 1, 4);
      const text = textEncoder.encode(input.text ?? "");
      // 文字放在暂存区后半段，前半段留给输出。
      ensure(text.byteLength * 2 + SCRATCH_BYTES);
      const half = scratchBytes >>> 1;
      new Uint8Array(wasm.memory.buffer, scratch + half, text.byteLength).set(text);
      wasm.ghostty_key_event_set_action(event, ACTIONS[input.action]);
      wasm.ghostty_key_event_set_key(event, KEYS.get(input.code) ?? 0);
      wasm.ghostty_key_event_set_mods(event, input.mods & MODS_MASK);
      wasm.ghostty_key_event_set_consumed_mods(event, 0);
      wasm.ghostty_key_event_set_composing(event, 0);
      wasm.ghostty_key_event_set_utf8(event, scratch + half, text.byteLength);
      wasm.ghostty_key_event_set_unshifted_codepoint(
        event,
        input.unshifted || usCodepoint(input.code),
      );
      const result = wasm.ghostty_key_encoder_encode(encoder, event, scratch, half, written);
      const length = new DataView(wasm.memory.buffer).getUint32(written, true);
      wasm.ghostty_key_event_set_utf8(event, 0, 0);
      // 暂存区一半（≥128 字节）放得下任何按键序列；编不出来就当没有输出。
      if (result !== 0) return new Uint8Array(0);
      return new Uint8Array(wasm.memory.buffer, scratch, length).slice();
    },
  };
}
