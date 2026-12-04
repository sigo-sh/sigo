// 打包格子与行附加区的格式（与 zig/sigo_vt.zig 一致，改动两边同步）。React-free，渲染端与解析 worker 共用。

/** 每格 4 个 u32：码位、前景、背景、样式。 */
export const CELL_WORDS = 4;
/** 每行附加区（多码位字素、超链接）的 u32 数。 */
export const EXTRA_WORDS = 256;
/** 行附加区头部 word 低 30 位：有效载荷的 u32 数量（高 2 位为 truncated 与 wrapped 标志）。 */
export const EXTRA_USED_MASK = 0x3fff_ffff;

/** wasm 侧 info 数组的槽位。 */
export const INFO = {
  cols: 0,
  rows: 1,
  dirtyRows: 2,
  full: 3,
  cursorX: 4,
  cursorY: 5,
  cursorFlags: 6,
  cursorStyle: 7,
  modes: 8,
  kitty: 9,
  altScreen: 10,
  scrollback: 11,
  historyCols: 13,
  /** 按键编码要看的非 DEC 模式状态，位见 {@link KEY_FLAGS}。 */
  keyFlags: 14,
} as const;

/** info.keyFlags 的位。 */
export const KEY_FLAGS = {
  /** xterm modifyOtherKeys 第 2 级（CSI > 4 ; 2 m）。 */
  modifyOtherKeys2: 1,
} as const;
export const INFO_WORDS = 32;

/** info.modes 的位序：第 i 位是 TRACKED_MODES[i] 这个 DEC 私有模式。 */
export const TRACKED_MODES = [
  1, 66, 2004, 9, 1000, 1002, 1003, 1005, 1006, 1015, 1004, 25, 1016, 2026, 7, 6, 12, 45, 67, 1035,
  1036,
] as const;
export type TrackedMode = (typeof TRACKED_MODES)[number];

export function modeBit(mode: TrackedMode): number {
  return 1 << TRACKED_MODES.indexOf(mode);
}

/** 样式位。 */
export const STYLE = {
  bold: 1,
  italic: 2,
  underline: 4,
  strikethrough: 8,
  inverse: 16,
  invisible: 32,
  blink: 64,
  faint: 128,
  hyperlink: 1024,
  grapheme: 2048,
  overline: 4096,
} as const;

export const WIDTH: {
  readonly narrow: 0;
  readonly wide: 1;
  readonly spacerTail: 2;
  readonly spacerHead: 3;
} = {
  narrow: 0,
  wide: 1,
  spacerTail: 2,
  spacerHead: 3,
};

export function cellWidth(style: number): number {
  return (style >>> 8) & 3;
}

/** 下划线样式：0 无、1 单线、2 双线、3 波浪、4 点线、5 虚线。 */
export function underlineStyle(style: number): number {
  return (style >>> 13) & 7;
}

export type CellColor =
  | { readonly kind: "default" }
  | { readonly kind: "palette"; readonly index: number }
  | { readonly kind: "rgb"; readonly rgb: number };

export function decodeColor(word: number): CellColor {
  const tag = (word >>> 24) & 3;
  if (tag === 1) return { kind: "palette", index: word & 0xff };
  if (tag === 2) return { kind: "rgb", rgb: word & 0xffffff };
  return { kind: "default" };
}

/** 光标标志位（info.cursorFlags）。 */
export const CURSOR = {
  inViewport: 1,
  visible: 2,
  blinking: 4,
  wideTail: 8,
  passwordInput: 16,
} as const;

export const CURSOR_STYLES = ["bar", "block", "underline", "block_hollow"] as const;
export type CursorStyle = (typeof CURSOR_STYLES)[number];

/** 行附加区里的一条超链接：覆盖 `x..xEnd`（含）。 */
export interface RowLink {
  readonly x: number;
  readonly xEnd: number;
  readonly uri: string;
}

/** 行附加区解出的内容。`truncated` 表示 wasm 侧放不下、丢弃过记录；`wrapped` 表示本行软换行到下一行。 */
export interface RowExtras {
  readonly wrapped: boolean;
  readonly graphemes: ReadonlyMap<number, readonly number[]>;
  readonly links: readonly RowLink[];
  readonly truncated: boolean;
}

const decoder = new TextDecoder();

/** 解一行的附加区。`extras` 从该行附加区起点开始（至少 EXTRA_WORDS 个 u32）。 */
export function decodeExtras(extras: Uint32Array, offset = 0): RowExtras {
  const head = extras[offset] ?? 0;
  const used = Math.min(head & EXTRA_USED_MASK, EXTRA_WORDS - 1);
  const graphemes = new Map<number, number[]>();
  const links: RowLink[] = [];
  let at = offset + 1;
  const end = offset + 1 + used;
  while (at + 2 <= end) {
    const kindLen = extras[at] ?? 0;
    const span = extras[at + 1] ?? 0;
    const kind = kindLen >>> 24;
    const len = kindLen & 0xff_ffff;
    const x = span & 0xffff;
    const payload = at + 2;
    if (kind === 1) {
      graphemes.set(x, Array.from(extras.subarray(payload, payload + len)));
      at = payload + len;
    } else if (kind === 2) {
      const words = Math.ceil(len / 4);
      const bytes = new Uint8Array(words * 4);
      new Uint32Array(bytes.buffer).set(extras.subarray(payload, payload + words));
      links.push({ x, xEnd: span >>> 16, uri: decoder.decode(bytes.subarray(0, len)) });
      at = payload + words;
    } else break;
  }
  return {
    graphemes,
    links,
    truncated: (head & 0x8000_0000) !== 0,
    wrapped: (head & 0x4000_0000) !== 0,
  };
}

/**
 * 一行的文字：宽字符尾格与行尾占位格跳过，空格子当空格，多码位字素拼回去，去掉行尾空白。
 * `cells` 从该行第一格起（cols × CELL_WORDS 个 u32）。
 */
export function rowText(cells: Uint32Array, cols: number, extras: RowExtras, offset = 0): string {
  return rawRowText(cells, cols, extras, offset).trimEnd();
}

/** 同 rowText，但保留行尾空白（软换行拼接时，行尾空格属于这一逻辑行）。 */
export function rawRowText(
  cells: Uint32Array,
  cols: number,
  extras: RowExtras,
  offset = 0,
): string {
  let text = "";
  for (let x = 0; x < cols; x += 1) {
    const base = offset + x * CELL_WORDS;
    const style = cells[base + 3] ?? 0;
    const width = cellWidth(style);
    if (width === WIDTH.spacerTail || width === WIDTH.spacerHead) continue;
    const codepoint = cells[base] ?? 0;
    if (codepoint === 0) {
      text += " ";
      continue;
    }
    text += String.fromCodePoint(codepoint);
    if ((style & STYLE.grapheme) !== 0)
      for (const extra of extras.graphemes.get(x) ?? []) text += String.fromCodePoint(extra);
  }
  return text;
}
