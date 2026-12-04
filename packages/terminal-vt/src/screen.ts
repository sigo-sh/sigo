// 每个终端一块 SharedArrayBuffer：解析 worker 写，渲染端读（ADR-0028）。React-free，只用 Atomics。
//
// 布局（Int32 / Uint32 word）：
//   [0, HEADER_WORDS)          头部：魔数、序号锁、帧号、容量、info（光标 / 模式位 / kitty 标志 / 历史行数）、标题长度
//   [TITLE_BASE, +TITLE_WORDS) 标题 UTF-8（最多 TITLE_BYTES 字节）
//   [rowFrames, +capRows)      每行最后一次写入时的帧号（行脏位：大于读者上次看到的帧号即为脏）
//   [cells, +capRows×capCols×4) 格子，行跨度按 capCols；格式见 layout.ts
//   [extras, +capRows×EXTRA_WORDS) 行附加区（多码位字素、超链接）
//
// 一致性用序号锁：写者先把 SEQ 加成奇数，写完再加成偶数；读者在两次读到同一个偶数之间拷走的内容才算数，
// 否则这一帧放弃、下一帧重读。行帧号只增不减，读者不清脏位，不会丢更新。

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

/** 头部槽位。 */
export const HEADER = {
  magic: 0,
  seq: 1,
  frame: 2,
  capCols: 3,
  capRows: 4,
  titleLength: 5,
  /** info 从这里开始，长 INFO_WORDS（槽位见 layout.ts 的 INFO）。 */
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

/** 能装下 `cols × rows` 的屏幕缓冲字节数。 */
export function screenBytes(capCols: number, capRows: number): number {
  return regions(capCols, capRows).words * 4;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** 一次读屏里写者需要的部分（与 VtFrame 同形，避免依赖 wasm 封装）。 */
export interface PackedFrame {
  readonly cols: number;
  readonly rows: number;
  readonly info: Uint32Array;
  readonly cells: Uint32Array;
  readonly extras: Uint32Array;
  readonly dirty: Uint8Array;
}

/** 解析 worker 一侧：把读屏结果写进 SAB。 */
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

  /** 最近一次发布的帧号（没发布过为 0）。 */
  get frame(): number {
    return this.#words[HEADER.frame] ?? 0;
  }

  /** 最近一次发布时的历史行数。 */
  get scrollback(): number {
    return this.#words[HEADER.info + INFO.scrollback] ?? 0;
  }

  /** 写入一次读屏：脏行、info、标题。返回新的帧号。 */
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
    // 叫醒在帧号上 `Atomics.waitAsync` 的读者（渲染 worker，SIGO-285），不必轮询。
    Atomics.notify(this.#seq, HEADER.frame);
    return next;
  }
}

/** 读者拷出的一致快照。`changedRows` 是自上次读以来重写过的行。 */
export interface ScreenSnapshot {
  readonly frame: number;
  readonly cols: number;
  readonly rows: number;
  readonly info: Uint32Array;
  readonly title: string;
  readonly changedRows: readonly number[];
}

/**
 * 渲染端一侧：持有一份本地副本，`read()` 只拷帧号变了的行。写者正在写或读的过程中被改写时返回 undefined，
 * 调用方下一帧重读。副本行跨度按 cols（不是 capCols）。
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

  /** 本地副本里第 `y` 行的格子（cols × 4 个 u32）。 */
  rowCells(y: number): Uint32Array {
    return this.#cells.subarray(y * this.#cols * CELL_WORDS, (y + 1) * this.#cols * CELL_WORDS);
  }

  /** 本地副本里第 `y` 行的附加区原始 word（EXTRA_WORDS 个 u32；交给渲染器逐行解）。 */
  rowExtraWords(y: number): Uint32Array {
    return this.#extras.subarray(y * EXTRA_WORDS, (y + 1) * EXTRA_WORDS);
  }

  rowExtras(y: number): RowExtras {
    return decodeExtras(this.#extras, y * EXTRA_WORDS);
  }

  /** 本地副本的文字，每行一项（复制、读屏与测试用）。 */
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
