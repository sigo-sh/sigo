// One SharedArrayBuffer per terminal: parser worker writes, renderer reads (ADR-0028). React-free, Atomics-only.
//
// Layout (Int32 / Uint32 words):
//   [0, HEADER_WORDS)            Header: magic, sequence lock, frame number, capacity, info (cursor / mode bits / kitty flags / scrollback lines), title length
//   [TITLE_BASE, +TITLE_WORDS)   Title UTF-8 (up to TITLE_BYTES bytes)
//   [rowFrames, +capRows)        Frame number when each row was last written (row dirty state: > reader's last seen frame means dirty)
//   [cells, +capRows*capCols*4)  Cells with stride capCols; format in layout.ts
//   [extras, +capRows*EXTRA_WORDS) Row extras (multi-codepoint graphemes, hyperlinks)
//
// Consistency uses a seqlock: writer increments SEQ to odd before writing and to even after; reader only keeps data copied
// between two matching even reads, otherwise drops the frame and re-reads next frame. Row frame numbers only increase,
// and the reader never clears dirty bits, so updates are never lost.

import {
  CELL_WORDS,
  EXTRA_USED_MASK,
  EXTRA_WORDS,
  INFO,
  INFO_WORDS,
  decodeExtras,
  rowText,
  type RowExtras,
} from "./layout.ts";

export { EXTRA_USED_MASK };

export const SCREEN_MAGIC = 0x5347_5631; // 'SGV1'
export const HEADER_WORDS = 64;
export const TITLE_BYTES = 1024;
const TITLE_WORDS = TITLE_BYTES / 4;
const TITLE_BASE = HEADER_WORDS;

/** Header slots. */
export const HEADER = {
  magic: 0,
  seq: 1,
  frame: 2,
  capCols: 3,
  capRows: 4,
  titleLength: 5,
  /** info starts here, length INFO_WORDS (slots defined by INFO in layout.ts). */
  info: 8,
} as const;

interface Regions {
  readonly rowFrames: number;
  readonly cells: number;
  readonly extras: number;
  readonly words: number;
}

function regions(capCols: number, capRows: number): Regions {
  const rowFrames = TITLE_BASE + TITLE_WORDS;
  const cells = rowFrames + capRows;
  const extras = cells + capRows * capCols * CELL_WORDS;
  return { rowFrames, cells, extras, words: extras + capRows * EXTRA_WORDS };
}

/** Byte length of a screen buffer that can hold `cols * rows`. */
export function screenBytes(capCols: number, capRows: number): number {
  return regions(capCols, capRows).words * 4;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** Subset of a screen capture needed by the writer (same shape as VtFrame without depending on the wasm wrapper). */
export interface PackedFrame {
  readonly cols: number;
  readonly rows: number;
  readonly info: Uint32Array;
  readonly cells: Uint32Array;
  readonly extras: Uint32Array;
  readonly dirty: Uint8Array;
}

/** Parser worker side: writes captured screen state into the SAB. */
export class ScreenWriter {
  readonly buffer: SharedArrayBuffer;
  readonly capCols: number;
  readonly capRows: number;
  readonly #words: Uint32Array;
  readonly #seq: Int32Array;
  readonly #regions: Regions;
  #title = "";

  constructor(capCols: number, capRows: number) {
    this.capCols = Math.max(1, capCols);
    this.capRows = Math.max(1, capRows);
    this.#regions = regions(this.capCols, this.capRows);
    this.buffer = new SharedArrayBuffer(this.#regions.words * 4);
    this.#words = new Uint32Array(this.buffer);
    this.#seq = new Int32Array(this.buffer);
    this.#words[HEADER.magic] = SCREEN_MAGIC;
    this.#words[HEADER.capCols] = this.capCols;
    this.#words[HEADER.capRows] = this.capRows;
  }

  fits(cols: number, rows: number): boolean {
    return cols <= this.capCols && rows <= this.capRows;
  }

  /** Most recently published frame number (0 if never published). */
  get frame(): number {
    return this.#words[HEADER.frame] ?? 0;
  }

  /** Scrollback line count at the most recent publish. */
  get scrollback(): number {
    return this.#words[HEADER.info + INFO.scrollback] ?? 0;
  }

  /** Write one capture: dirty rows, info, and title. Returns the new frame number. */
  publish(frame: PackedFrame, title: string): number {
    if (!this.fits(frame.cols, frame.rows))
      throw new Error("Screen exceeds SAB capacity; allocate a larger buffer first.");
    const words = this.#words;
    const { rowFrames, cells, extras } = this.#regions;
    Atomics.add(this.#seq, HEADER.seq, 1);
    const next = (words[HEADER.frame] ?? 0) + 1;
    const rowWords = frame.cols * CELL_WORDS;
    for (let y = 0; y < frame.rows; y += 1) {
      if (frame.dirty[y] !== 1) continue;
      words.set(
        frame.cells.subarray(y * rowWords, (y + 1) * rowWords),
        cells + y * this.capCols * CELL_WORDS,
      );
      words.set(
        frame.extras.subarray(y * EXTRA_WORDS, (y + 1) * EXTRA_WORDS),
        extras + y * EXTRA_WORDS,
      );
      words[rowFrames + y] = next;
    }
    words.set(frame.info.subarray(0, INFO_WORDS), HEADER.info);
    if (title !== this.#title) {
      this.#title = title;
      const bytes = encoder.encode(title).subarray(0, TITLE_BYTES);
      new Uint8Array(this.buffer, TITLE_BASE * 4, TITLE_BYTES).set(bytes);
      words[HEADER.titleLength] = bytes.byteLength;
    }
    Atomics.store(this.#seq, HEADER.frame, next);
    Atomics.add(this.#seq, HEADER.seq, 1);
    // Wake readers awaiting the frame number with `Atomics.waitAsync` (render worker, SIGO-285) without polling.
    Atomics.notify(this.#seq, HEADER.frame);
    return next;
  }
}

/** Consistent snapshot copied by a reader. `changedRows` lists rows rewritten since the last read. */
export interface ScreenSnapshot {
  readonly frame: number;
  readonly cols: number;
  readonly rows: number;
  readonly info: Uint32Array;
  readonly title: string;
  readonly changedRows: readonly number[];
}

/**
 * Renderer side: holds a local copy and `read()` only copies rows whose frame number changed. Returns undefined if
 * the writer is mid-write or overwrote during the read, so the caller retries next frame. Local row stride is cols (not capCols).
 */
export class ScreenReader {
  readonly buffer: SharedArrayBuffer;
  readonly #words: Uint32Array;
  readonly #seq: Int32Array;
  readonly #regions: Regions;
  readonly #capCols: number;
  readonly #capRows: number;
  #seen = 0;
  #cols = 0;
  #rows = 0;
  #cells: Uint32Array;
  #extras: Uint32Array;
  readonly #info = new Uint32Array(INFO_WORDS);
  #title = "";

  constructor(buffer: SharedArrayBuffer) {
    this.buffer = buffer;
    this.#words = new Uint32Array(buffer);
    this.#seq = new Int32Array(buffer);
    if (this.#words[HEADER.magic] !== SCREEN_MAGIC)
      throw new Error("Not a terminal screen buffer.");
    this.#capCols = this.#words[HEADER.capCols] ?? 1;
    this.#capRows = this.#words[HEADER.capRows] ?? 1;
    this.#regions = regions(this.#capCols, this.#capRows);
    if (buffer.byteLength < this.#regions.words * 4)
      throw new Error("Screen buffer byte length does not match capacity.");
    this.#cells = new Uint32Array(this.#capCols * this.#capRows * CELL_WORDS);
    this.#extras = new Uint32Array(this.#capRows * EXTRA_WORDS);
  }

  read(): ScreenSnapshot | undefined {
    const before = Atomics.load(this.#seq, HEADER.seq);
    if ((before & 1) !== 0) return undefined;
    const words = this.#words;
    const frame = words[HEADER.frame] ?? 0;
    const info = words.slice(HEADER.info, HEADER.info + INFO_WORDS);
    const cols = Math.min(info[INFO.cols] ?? 0, this.#capCols);
    const rows = Math.min(info[INFO.rows] ?? 0, this.#capRows);
    const resized = cols !== this.#cols || rows !== this.#rows;
    const { rowFrames, cells, extras } = this.#regions;
    const changed: number[] = [];
    const nextCells = resized ? new Uint32Array(this.#cells.length) : this.#cells;
    const nextExtras = resized ? new Uint32Array(this.#extras.length) : this.#extras;
    for (let y = 0; y < rows; y += 1) {
      if (!resized && (words[rowFrames + y] ?? 0) <= this.#seen) continue;
      const from = cells + y * this.#capCols * CELL_WORDS;
      nextCells.set(words.subarray(from, from + cols * CELL_WORDS), y * cols * CELL_WORDS);
      nextExtras.set(
        words.subarray(extras + y * EXTRA_WORDS, extras + (y + 1) * EXTRA_WORDS),
        y * EXTRA_WORDS,
      );
      changed.push(y);
    }
    const titleLength = Math.min(words[HEADER.titleLength] ?? 0, TITLE_BYTES);
    const title = decoder.decode(new Uint8Array(this.buffer, TITLE_BASE * 4, titleLength).slice());
    if (Atomics.load(this.#seq, HEADER.seq) !== before) return undefined;
    this.#cells = nextCells;
    this.#extras = nextExtras;
    this.#cols = cols;
    this.#rows = rows;
    this.#seen = frame;
    this.#info.set(info);
    this.#title = title;
    return { frame, cols, rows, info: this.#info, title, changedRows: changed };
  }

  /** Row `y` cells in the local copy (cols * 4 u32s). */
  rowCells(y: number): Uint32Array {
    return this.#cells.subarray(y * this.#cols * CELL_WORDS, (y + 1) * this.#cols * CELL_WORDS);
  }

  /** Raw extra words for row `y` in the local copy (EXTRA_WORDS u32s; decoded per row by the renderer). */
  rowExtraWords(y: number): Uint32Array {
    return this.#extras.subarray(y * EXTRA_WORDS, (y + 1) * EXTRA_WORDS);
  }

  rowExtras(y: number): RowExtras {
    return decodeExtras(this.#extras, y * EXTRA_WORDS);
  }

  /** Text of the local copy, one string per row (for copy, screen reads, and tests). */
  lines(): string[] {
    const lines: string[] = [];
    for (let y = 0; y < this.#rows; y += 1)
      lines.push(rowText(this.#cells, this.#cols, this.rowExtras(y), y * this.#cols * CELL_WORDS));
    return lines;
  }

  get title(): string {
    return this.#title;
  }
}
