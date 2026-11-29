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

/** 模式位：按 Host `TRACKED_MODES` 的顺序是这些 DEC 私有模式，最后一位是「在备用屏」。 */
export const SCREEN_MODES = [
  1, 66, 2004, 9, 1000, 1002, 1003, 1005, 1006, 1015, 1004, 25, 1016,
] as const;
export const ALTERNATE_SCREEN_BIT: number = 1 << SCREEN_MODES.length;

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

/** Host 发来的任意一份帧。 */
export type HostFrame = ScreenFrame | HistoryFrame;

export class ScreenFrameError extends Error {
  constructor(message: string) {
    super(`差分帧不合规：${message}`);
    this.name = "ScreenFrameError";
  }
}

const CURSOR_STYLES: readonly ScreenCursorStyle[] = ["bar", "block", "underline", "block-hollow"];
const KINDS = { 1: "snapshot", 2: "delta", 3: "size", 4: "history" } as const;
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
  const lines: ScreenCell[][] = [];
  for (let count = reader.u16(); count > 0; count--) lines.push(readCells(reader));
  if (!reader.done) throw new ScreenFrameError("帧尾有多余字节");
  if (oldest > end) throw new ScreenFrameError("历史最旧序号大于末尾");
  if (first < oldest || first + lines.length > end)
    throw new ScreenFrameError("历史行超出 Host 现有范围");
  const page = (flags & 2) !== 0;
  if (!page && first + lines.length !== end) throw new ScreenFrameError("追加的历史行没有接到末尾");
  return { kind: "history", cols, rows, reset: (flags & 1) !== 0, page, oldest, end, first, lines };
}

/** 解一份差分帧（屏幕帧）；历史帧在这里不合规，要收历史帧用 {@link decodeHostFrame}。 */
export function decodeScreenFrame(buffer: ArrayBuffer): ScreenFrame {
  const frame = decodeHostFrame(buffer);
  if (frame.kind === "history") throw new ScreenFrameError("未知帧类型 4");
  return frame;
}

/** 解 Host 发来的任意一份帧：屏幕帧或历史帧。 */
export function decodeHostFrame(buffer: ArrayBuffer): HostFrame {
  const reader = new Reader(buffer);
  const version = reader.u8();
  if (version !== SCREEN_FRAME_VERSION) throw new ScreenFrameError(`未知版本 ${version}`);
  const code = reader.u8();
  const kind = code === 1 || code === 2 || code === 3 || code === 4 ? KINDS[code] : undefined;
  if (!kind) throw new ScreenFrameError(`未知帧类型 ${code}`);
  const cols = reader.u16();
  const rows = reader.u16();
  reader.u16();
  if (!cols || !rows) throw new ScreenFrameError("网格为空");
  if (kind === "history") return readHistory(reader, cols, rows);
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
  const title = flags & 1 ? reader.text(reader.u32()) : undefined;
  const lines: ScreenLine[] = [];
  for (let count = reader.u16(); count > 0; count--) lines.push(readLine(reader, cols, rows));
  if (!reader.done) throw new ScreenFrameError("帧尾有多余字节");
  return {
    kind,
    cols,
    rows,
    cursor: { x, y, visible: (cursorByte & 1) === 1, style },
    modes,
    ...(title !== undefined && { title }),
    lines,
  };
}
