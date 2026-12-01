// 屏幕差分协议 v1 的解码（Host → 渲染端，ADR-0017「差分帧格式」）。编码在 crates/host/src/frame.rs。
// 帧是外部输入：逐字节核对边界，格式不对就抛 ScreenFrameError，不跳过继续。React-free，浏览器与 Node 通用。

/** 帧格式版本（帧头第一个字节）。 */
export const SCREEN_FRAME_VERSION = 1;

/** 格子颜色：-1 = 默认色，0–255 = 调色板序号，`RGB_COLOR | 0xRRGGBB` = 真彩色。 */
export type ScreenColor = number;
/** 真彩色标记位：颜色值 ≥ 它时低 24 位是 0xRRGGBB。 */
export const RGB_COLOR = 0x1_00_00_00;
export const DEFAULT_COLOR = -1;

/** 一格。`width` 0 是宽字符的尾格（不画），`text` 空串是空白格。`attrs` 与 ghostty-web `CellFlags` 同值。 */
export interface ScreenCell {
  readonly text: string;
  readonly width: 0 | 1 | 2;
  readonly attrs: number;
  readonly fg: ScreenColor;
  readonly bg: ScreenColor;
  /** OSC 8 超链接的目标（SIGO-193，只有要了附加内容的订阅才带）；不在链接里时省略。 */
  readonly link?: string;
}

export interface ScreenLine {
  readonly y: number;
  readonly cells: readonly ScreenCell[];
}

export type ScreenCursorStyle = "bar" | "block" | "underline" | "block-hollow";

export interface ScreenCursor {
  readonly x: number;
  readonly y: number;
  readonly visible: boolean;
  readonly style: ScreenCursorStyle;
}

/** 模式位的低位按 Host `TRACKED_MODES` 排列，随后一位是「在备用屏」。 */
export const SCREEN_MODES = [
  1, 66, 2004, 9, 1000, 1002, 1003, 1005, 1006, 1015, 1004, 25, 1016,
] as const;
export const ALTERNATE_SCREEN_BIT: number = 1 << SCREEN_MODES.length;
const KITTY_KEYBOARD_SHIFT = 14;
const KITTY_KEYBOARD_KNOWN = 1 << 22;

export type ScreenFrame =
  /** 尺寸帧：网格变了，后面紧跟一份整屏快照。 */
  | { readonly kind: "size"; readonly cols: number; readonly rows: number }
  | {
      /** `snapshot` 带全部行与标题；`delta` 只带变了的行，标题变了才带。 */
      readonly kind: "snapshot" | "delta";
      readonly cols: number;
      readonly rows: number;
      readonly cursor: ScreenCursor;
      readonly modes: number;
      /** 同一订阅内的恢复世代；未绑定（帧头为 0）时省略。 */
      readonly resumeId?: number;
      /** 活动屏的 kitty 标志。0 表示未启用；旧帧或读取失败时省略。 */
      readonly kittyKeyboardFlags?: number;
      readonly title?: string;
      readonly lines: readonly ScreenLine[];
    };

/**
 * 历史帧（类型 4，SIGO-181）：主屏滚出视口的行。每行历史有一个只增的序号，Host 现有历史是 `[oldest, end)`。
 * 追加帧（`page` 为假）带其中最新的一段（`first + lines.length === end`）；页帧应渲染端的拉取请求带更旧的一段，
 * 不改 `end`。`reset` 时渲染端先丢掉缓存的全部历史行再收（换行重排、订阅开始、恢复订阅）。
 * 与 {@link ScreenFrame} 分开：只关心屏幕的消费方不必处理它。
 */
export interface HistoryFrame {
  readonly kind: "history";
  readonly cols: number;
  readonly rows: number;
  readonly reset: boolean;
  readonly page: boolean;
  readonly oldest: number;
  readonly end: number;
  readonly first: number;
  /** 旧到新，每行是一串格子（格数一般等于 `cols`）。 */
  readonly lines: readonly (readonly ScreenCell[])[];
}

/**
 * kitty 图片的一处放置（SIGO-193）：画在视口第 `row` 行第 `col` 列起（行可为负 = 顶部已滚出），再偏移
 * `x`/`y` 像素，画成 `width`×`height`。这些像素按 Host 的格子口径（放置帧的 `cellWidth`/`cellHeight`），
 * 渲染端按自己的格子等比换算。`source*` 是原图上的源矩形。`z` < 0 在文字下方。
 */
export interface ImagePlacement {
  readonly image: number;
  readonly placement: number;
  readonly col: number;
  readonly row: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly sourceX: number;
  readonly sourceY: number;
  readonly sourceWidth: number;
  readonly sourceHeight: number;
  readonly z: number;
}

/**
 * 附加内容帧（SIGO-193，只发给要了附加内容的订阅）：
 * - `placements`（类型 5）：整份替换当前屏幕的图片放置；
 * - `image`（类型 6）：一张图片的 RGBA 像素（原图太大时 Host 抽样缩小过，`sourceWidth`/`sourceHeight` 是原图尺寸）；
 * - `clipboard`（类型 7）：程序经 OSC 52 写剪贴板（写不写由渲染端按焦点决定）。
 */
export type ExtraFrame =
  | {
      readonly kind: "placements";
      readonly cols: number;
      readonly rows: number;
      readonly cellWidth: number;
      readonly cellHeight: number;
      readonly placements: readonly ImagePlacement[];
    }
  | {
      readonly kind: "image";
      readonly cols: number;
      readonly rows: number;
      readonly id: number;
      readonly width: number;
      readonly height: number;
      readonly sourceWidth: number;
      readonly sourceHeight: number;
      readonly rgba: Uint8ClampedArray<ArrayBuffer>;
    }
  | {
      readonly kind: "clipboard";
      readonly cols: number;
      readonly rows: number;
      readonly target: "standard" | "selection" | "primary";
      readonly text: string;
    };

/** Host 发来的任意一份帧。 */
export type HostFrame = ScreenFrame | HistoryFrame | ExtraFrame;

export class ScreenFrameError extends Error {
  constructor(message: string) {
    super(`差分帧不合规：${message}`);
    this.name = "ScreenFrameError";
  }
}

const CURSOR_STYLES: readonly ScreenCursorStyle[] = ["bar", "block", "underline", "block-hollow"];
const KINDS = {
  1: "snapshot",
  2: "delta",
  3: "size",
  4: "history",
  5: "placements",
  6: "image",
  7: "clipboard",
} as const;
const CLIPBOARD_TARGETS = ["standard", "selection", "primary"] as const;
/** 一份图片帧最多的像素字节（Host 超过就缩小）；再大当坏帧。 */
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const decoder = new TextDecoder("utf-8", { fatal: true });

class Reader {
  readonly #view: DataView;
  readonly #bytes: Uint8Array;
  #at = 0;

  constructor(buffer: ArrayBuffer) {
    this.#view = new DataView(buffer);
    this.#bytes = new Uint8Array(buffer);
  }

  get done() {
    return this.#at === this.#bytes.length;
  }

  /** 剩下的全部字节（视图，不拷贝）。 */
  rest() {
    const bytes = this.#bytes.subarray(this.#at);
    this.#at = this.#bytes.length;
    return bytes;
  }

  i32() {
    this.#need(4);
    const value = this.#view.getInt32(this.#at, true);
    this.#at += 4;
    return value;
  }

  #need(length: number) {
    if (this.#at + length > this.#bytes.length) throw new ScreenFrameError("提前结束");
  }

  u8() {
    this.#need(1);
    return this.#view.getUint8(this.#at++);
  }

  u16() {
    this.#need(2);
    const value = this.#view.getUint16(this.#at, true);
    this.#at += 2;
    return value;
  }

  u32() {
    this.#need(4);
    const value = this.#view.getUint32(this.#at, true);
    this.#at += 4;
    return value;
  }

  /** u64 序号：超过 2^53 的值 JS 数字表示不了，按不合规处理。 */
  sequence() {
    this.#need(8);
    const value = this.#view.getBigUint64(this.#at, true);
    this.#at += 8;
    if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new ScreenFrameError("历史序号过大");
    return Number(value);
  }

  text(length: number) {
    this.#need(length);
    const bytes = this.#bytes.subarray(this.#at, this.#at + length);
    this.#at += length;
    try {
      return decoder.decode(bytes);
    } catch {
      throw new ScreenFrameError("文字不是 UTF-8");
    }
  }

  color(): ScreenColor {
    const tag = this.u8();
    if (tag === 0) return DEFAULT_COLOR;
    if (tag === 1) return this.u8();
    if (tag === 2) return RGB_COLOR | (this.u8() << 16) | (this.u8() << 8) | this.u8();
    throw new ScreenFrameError(`未知颜色标记 ${tag}`);
  }
}

function readCells(reader: Reader): ScreenCell[] {
  const cells: ScreenCell[] = [];
  for (let runs = reader.u16(); runs > 0; runs--) {
    const attrs = reader.u8();
    const fg = reader.color();
    const bg = reader.color();
    for (let count = reader.u16(); count > 0; count--) {
      const width = reader.u8();
      if (width !== 0 && width !== 1 && width !== 2)
        throw new ScreenFrameError(`未知格子宽度 ${width}`);
      cells.push({ text: reader.text(reader.u8()), width, attrs, fg, bg });
    }
  }
  return cells;
}

/**
 * 帧尾的链接区段（SIGO-193）：`row` 对屏幕帧是行号、对历史帧是下标。返回按行收好的链接（列 → 目标）；
 * 区段指向帧里没有的行或越出列数时不合规。
 */
function readLinks(
  reader: Reader,
  lines: readonly (readonly ScreenCell[])[],
  rowIndex: (row: number) => number,
): Map<number, Map<number, string>> {
  const links = new Map<number, Map<number, string>>();
  for (let count = reader.u16(); count > 0; count--) {
    const row = reader.u16();
    const start = reader.u16();
    const length = reader.u16();
    const uri = reader.text(reader.u16());
    const index = rowIndex(row);
    const cells = lines[index];
    if (!cells || !length || start + length > cells.length)
      throw new ScreenFrameError(`链接区段越界（行 ${row}，列 ${start}+${length}）`);
    const columns = links.get(index) ?? new Map<number, string>();
    for (let col = start; col < start + length; col++) columns.set(col, uri);
    links.set(index, columns);
  }
  return links;
}

function withLinks(cells: ScreenCell[], columns: Map<number, string> | undefined): ScreenCell[] {
  if (!columns) return cells;
  return cells.map((cell, col) => {
    const link = columns.get(col);
    return link === undefined ? cell : { ...cell, link };
  });
}

function readPlacements(reader: Reader, cols: number, rows: number): ExtraFrame {
  const cellWidth = reader.u16();
  const cellHeight = reader.u16();
  const placements: ImagePlacement[] = [];
  for (let count = reader.u16(); count > 0; count--) {
    placements.push({
      image: reader.u32(),
      placement: reader.u32(),
      col: reader.i32(),
      row: reader.i32(),
      x: reader.u32(),
      y: reader.u32(),
      width: reader.u32(),
      height: reader.u32(),
      sourceX: reader.u32(),
      sourceY: reader.u32(),
      sourceWidth: reader.u32(),
      sourceHeight: reader.u32(),
      z: reader.i32(),
    });
  }
  if (!reader.done) throw new ScreenFrameError("帧尾有多余字节");
  return { kind: "placements", cols, rows, cellWidth, cellHeight, placements };
}

function readImage(reader: Reader, cols: number, rows: number): ExtraFrame {
  const id = reader.u32();
  const width = reader.u32();
  const height = reader.u32();
  const sourceWidth = reader.u32();
  const sourceHeight = reader.u32();
  const pixels = reader.rest();
  if (!width || !height || pixels.length !== width * height * 4 || pixels.length > MAX_IMAGE_BYTES)
    throw new ScreenFrameError("图片像素与尺寸不符");
  return {
    kind: "image",
    cols,
    rows,
    id,
    width,
    height,
    sourceWidth,
    sourceHeight,
    rgba: new Uint8ClampedArray(pixels),
  };
}

function readClipboard(reader: Reader, cols: number, rows: number): ExtraFrame {
  const target = CLIPBOARD_TARGETS[reader.u8()];
  if (!target) throw new ScreenFrameError("未知剪贴板目标");
  const bytes = reader.rest();
  let text: string;
  try {
    text = decoder.decode(bytes);
  } catch {
    throw new ScreenFrameError("文字不是 UTF-8");
  }
  return { kind: "clipboard", cols, rows, target, text };
}

function readLine(reader: Reader, cols: number, rows: number): ScreenLine {
  const y = reader.u16();
  if (y >= rows) throw new ScreenFrameError(`行号 ${y} 超出 ${rows} 行`);
  const cells = readCells(reader);
  if (cells.length !== cols)
    throw new ScreenFrameError(`第 ${y} 行有 ${cells.length} 格，应为 ${cols}`);
  return { y, cells };
}

function readHistory(reader: Reader, cols: number, rows: number): HistoryFrame {
  const flags = reader.u8();
  const oldest = reader.sequence();
  const end = reader.sequence();
  const first = reader.sequence();
  let lines: ScreenCell[][] = [];
  for (let count = reader.u16(); count > 0; count--) lines.push(readCells(reader));
  if (flags & 4) {
    const links = readLinks(reader, lines, (row) => row);
    lines = lines.map((cells, index) => withLinks(cells, links.get(index)));
  }
  if (!reader.done) throw new ScreenFrameError("帧尾有多余字节");
  if (oldest > end) throw new ScreenFrameError("历史最旧序号大于末尾");
  if (first < oldest || first + lines.length > end)
    throw new ScreenFrameError("历史行超出 Host 现有范围");
  const page = (flags & 2) !== 0;
  if (!page && first + lines.length !== end) throw new ScreenFrameError("追加的历史行没有接到末尾");
  return { kind: "history", cols, rows, reset: (flags & 1) !== 0, page, oldest, end, first, lines };
}

/** 解一份差分帧（屏幕帧）；历史帧与附加内容帧在这里不合规，要收它们用 {@link decodeHostFrame}。 */
export function decodeScreenFrame(buffer: ArrayBuffer): ScreenFrame {
  const frame = decodeHostFrame(buffer);
  if (frame.kind === "history") throw new ScreenFrameError("未知帧类型 4");
  if (frame.kind === "placements" || frame.kind === "image" || frame.kind === "clipboard")
    throw new ScreenFrameError(`未知帧类型 ${new Uint8Array(buffer)[1] ?? 0}`);
  return frame;
}

/** 解 Host 发来的任意一份帧：屏幕帧或历史帧。 */
export function decodeHostFrame(buffer: ArrayBuffer): HostFrame {
  const reader = new Reader(buffer);
  const version = reader.u8();
  if (version !== SCREEN_FRAME_VERSION) throw new ScreenFrameError(`未知版本 ${version}`);
  const code = reader.u8();
  const kind =
    code === 1 || code === 2 || code === 3 || code === 4 || code === 5 || code === 6 || code === 7
      ? KINDS[code]
      : undefined;
  if (!kind) throw new ScreenFrameError(`未知帧类型 ${code}`);
  const cols = reader.u16();
  const rows = reader.u16();
  const resumeId = reader.u16();
  if (!cols || !rows) throw new ScreenFrameError("网格为空");
  if (kind === "history") return readHistory(reader, cols, rows);
  if (kind === "placements") return readPlacements(reader, cols, rows);
  if (kind === "image") return readImage(reader, cols, rows);
  if (kind === "clipboard") return readClipboard(reader, cols, rows);
  if (kind === "size") {
    if (!reader.done) throw new ScreenFrameError("尺寸帧带了多余字节");
    return { kind, cols, rows };
  }
  const flags = reader.u8();
  const x = reader.u16();
  const y = reader.u16();
  const cursorByte = reader.u8();
  const style = CURSOR_STYLES[(cursorByte >> 1) & 3] ?? "block";
  const modes = reader.u32();
  const kittyKeyboardFlags =
    (modes & KITTY_KEYBOARD_KNOWN) !== 0 ? (modes >>> KITTY_KEYBOARD_SHIFT) & 0xff : undefined;
  const title = flags & 1 ? reader.text(reader.u32()) : undefined;
  let lines: ScreenLine[] = [];
  for (let count = reader.u16(); count > 0; count--) lines.push(readLine(reader, cols, rows));
  if (flags & 2) {
    const links = readLinks(
      reader,
      lines.map((line) => line.cells),
      (row) => lines.findIndex((line) => line.y === row),
    );
    lines = lines.map((line, index) => ({
      y: line.y,
      cells: withLinks([...line.cells], links.get(index)),
    }));
  }
  if (!reader.done) throw new ScreenFrameError("帧尾有多余字节");
  return {
    kind,
    cols,
    rows,
    cursor: { x, y, visible: (cursorByte & 1) === 1, style },
    modes,
    ...(resumeId !== 0 && { resumeId }),
    ...(kittyKeyboardFlags !== undefined && { kittyKeyboardFlags }),
    ...(title !== undefined && { title }),
    lines,
  };
}
