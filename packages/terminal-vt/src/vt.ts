// wasm 版 libghostty-vt 的单线程封装：一个 wasm 实例里挂多个终端。解析 worker 与 Node 测试共用。
// React-free，只用 WebAssembly 与 TextEncoder/TextDecoder。

import {
  CELL_WORDS,
  CURSOR,
  CURSOR_STYLES,
  EXTRA_WORDS,
  INFO,
  INFO_WORDS,
  TRACKED_MODES,
  decodeExtras,
  rawRowText,
  type CursorStyle,
  type TrackedMode,
} from "./layout.ts";

/** 单次喂入 wasm 的最大字节数（ADR-0028：写入按 ≤64 KB 切片）。 */
export const WRITE_SLICE_BYTES: number = 64 * 1024;

/** 可见与最近访问的终端保留的历史行数。 */
export const RECENT_SCROLLBACK_LINES = 10_000;
/** 后台终端保留的历史行数。 */
export const BACKGROUND_SCROLLBACK_LINES = 2000;

interface VtExports {
  readonly memory: WebAssembly.Memory;
  ghostty_wasm_alloc(len: number): number;
  ghostty_wasm_free(ptr: number, len: number): void;
  sigo_vt_new(cols: number, rows: number, scrollback: number): number;
  sigo_vt_free(term: number): void;
  sigo_vt_set_scrollback(term: number, lines: number): void;
  sigo_vt_write(term: number, ptr: number, len: number): void;
  sigo_vt_resize(term: number, cols: number, rows: number): number;
  sigo_vt_info(term: number): number;
  sigo_vt_events(term: number): number;
  sigo_vt_events_len(term: number): number;
  sigo_vt_events_clear(term: number): void;
  sigo_vt_buffer(term: number, which: number, history: number): number;
  sigo_vt_capture(term: number, full: number): number;
  sigo_vt_history(term: number, start: number, count: number): number;
  sigo_vt_search(
    term: number,
    needle: number,
    len: number,
    caseSensitive: number,
    out: number,
    cap: number,
  ): number;
}

const FUNCTIONS = [
  "ghostty_wasm_alloc",
  "ghostty_wasm_free",
  "sigo_vt_new",
  "sigo_vt_free",
  "sigo_vt_set_scrollback",
  "sigo_vt_write",
  "sigo_vt_resize",
  "sigo_vt_info",
  "sigo_vt_events",
  "sigo_vt_events_len",
  "sigo_vt_events_clear",
  "sigo_vt_buffer",
  "sigo_vt_capture",
  "sigo_vt_history",
  "sigo_vt_search",
] as const;

function bindExports(raw: WebAssembly.Exports): VtExports {
  const memory = raw["memory"];
  if (!(memory instanceof WebAssembly.Memory)) throw new Error("wasm 缺少 memory 导出");
  for (const name of FUNCTIONS)
    if (typeof raw[name] !== "function")
      throw new Error(`wasm 缺少导出 ${name}（不是 Sigo 编的 libghostty-vt？）`);
  // 上面已逐个核对导出存在且为函数；wasm 导出没有运行时签名，只能在此处约定。
  return raw as unknown as VtExports;
}

/** 程序经 VT 要终端做的事。剪贴板只收 OSC 52 写入的文本表示；读取一律拒绝。 */
export type VtEvent =
  | { readonly kind: "bell" }
  | { readonly kind: "title"; readonly title: string }
  | {
      readonly kind: "clipboard";
      readonly target: "standard" | "selection" | "primary";
      readonly text: string;
    };

export interface VtCursor {
  readonly x: number;
  readonly y: number;
  readonly inViewport: boolean;
  readonly visible: boolean;
  readonly blinking: boolean;
  readonly style: CursorStyle;
}

/**
 * 一次读屏的结果。`cells`、`extras`、`dirty` 是 wasm 内存上的视图，只在下一次调用本运行时之前有效：
 * 调用方要立刻拷走。`dirty[y] === 1` 的行本次重新打包过。
 */
export interface VtFrame {
  readonly cols: number;
  readonly rows: number;
  readonly full: boolean;
  readonly dirtyRows: number;
  readonly info: Uint32Array;
  readonly cells: Uint32Array;
  readonly extras: Uint32Array;
  readonly dirty: Uint8Array;
}

/** 打包好的历史行（拷贝，可长期持有）：`rows` 行 × `cols` 列，格式同屏幕。 */
export interface VtHistory {
  readonly start: number;
  readonly rows: number;
  readonly cols: number;
  readonly cells: Uint32Array;
  readonly extras: Uint32Array;
}

export interface SearchPoint {
  readonly x: number;
  /** 整屏坐标：0 是最旧的一行历史。 */
  readonly y: number;
}

export interface SearchMatch {
  readonly start: SearchPoint;
  readonly end: SearchPoint;
}

export interface SearchResult {
  readonly total: number;
  /** 从新到旧（按起点倒序），最多 `limit` 个。 */
  readonly matches: readonly SearchMatch[];
}

/**
 * 历史与搜索结果对应的屏幕 SAB 状态（SIGO-287）：worker 先把积压的画面发布再读，`frame` 是此刻 SAB 的帧号，
 * `scrollback` 是同一帧的历史行数。`held` 为真时程序开着同步输出（DEC 2026），SAB 暂未跟上终端状态，
 * 结果的坐标不能套到当前画面上，调用方稍后重试。
 */
export interface ScreenStamp {
  readonly frame: number;
  readonly scrollback: number;
  readonly held: boolean;
}

export type StampedHistory = VtHistory & ScreenStamp;
export type StampedSearch = SearchResult & ScreenStamp;

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const CLIPBOARD_TARGETS = ["standard", "selection", "primary"] as const;

/** 一个 wasm 实例。内存只增不减，`memoryBytes` 供调用方按上限重建。 */
export class VtRuntime {
  readonly #x: VtExports;
  readonly #scratch: number;
  readonly #terminals = new Set<VtTerminal>();

  constructor(instance: WebAssembly.Instance) {
    this.#x = bindExports(instance.exports);
    this.#scratch = this.#x.ghostty_wasm_alloc(WRITE_SLICE_BYTES);
    if (this.#scratch === 0) throw new Error("wasm 内存不足");
  }

  get memoryBytes(): number {
    return this.#x.memory.buffer.byteLength;
  }

  createTerminal(
    cols: number,
    rows: number,
    scrollback: number = RECENT_SCROLLBACK_LINES,
  ): VtTerminal {
    const handle = this.#x.sigo_vt_new(clampSize(cols), clampSize(rows), scrollback);
    if (handle === 0) throw new Error("wasm 内存不足，无法创建终端");
    const terminal = new VtTerminal(this.#x, this.#scratch, handle, () =>
      this.#terminals.delete(terminal),
    );
    this.#terminals.add(terminal);
    return terminal;
  }

  get terminals(): number {
    return this.#terminals.size;
  }
}

/** 从已编译的模块建一个运行时（wasm 不需要任何导入）。 */
export async function createVtRuntime(module: WebAssembly.Module): Promise<VtRuntime> {
  const instance = await WebAssembly.instantiate(module, {});
  return new VtRuntime(instance);
}

function clampSize(value: number): number {
  return Math.max(1, Math.min(0xffff, Math.floor(value)));
}

export class VtTerminal {
  readonly #x: VtExports;
  readonly #scratch: number;
  readonly #release: () => void;
  #handle: number;
  #title = "";

  constructor(x: VtExports, scratch: number, handle: number, release: () => void) {
    this.#x = x;
    this.#scratch = scratch;
    this.#handle = handle;
    this.#release = release;
  }

  #live(): number {
    if (this.#handle === 0) throw new Error("终端已释放");
    return this.#handle;
  }

  /** 喂入 VT 字节（可在任意位置截断，解析状态跨调用保留）。按 ≤64 KB 切片写入。 */
  write(bytes: Uint8Array): void {
    const handle = this.#live();
    for (let offset = 0; offset < bytes.byteLength; offset += WRITE_SLICE_BYTES) {
      const part = bytes.subarray(offset, offset + WRITE_SLICE_BYTES);
      new Uint8Array(this.#x.memory.buffer, this.#scratch, part.byteLength).set(part);
      this.#x.sigo_vt_write(handle, this.#scratch, part.byteLength);
    }
  }

  resize(cols: number, rows: number): void {
    this.#x.sigo_vt_resize(this.#live(), clampSize(cols), clampSize(rows));
  }

  /** 历史最多约 `lines` 行（库按页裁剪，实际略多），字节上限始终去掉。 */
  setScrollback(lines: number): void {
    this.#x.sigo_vt_set_scrollback(this.#live(), Math.max(0, Math.floor(lines)));
  }

  /** 读屏：`full` 时整屏，否则只打包脏行。 */
  capture(full = false): VtFrame {
    const handle = this.#live();
    const result = this.#x.sigo_vt_capture(handle, full ? 1 : 0);
    if (result < 0) throw new Error("wasm 内存不足，读屏失败");
    const buffer = this.#x.memory.buffer;
    const info = new Uint32Array(buffer, this.#x.sigo_vt_info(handle), INFO_WORDS);
    const cols = info[INFO.cols] ?? 0;
    const rows = info[INFO.rows] ?? 0;
    return {
      cols,
      rows,
      full: info[INFO.full] === 1,
      dirtyRows: info[INFO.dirtyRows] ?? 0,
      info,
      cells: new Uint32Array(
        buffer,
        this.#x.sigo_vt_buffer(handle, 0, 0),
        cols * rows * CELL_WORDS,
      ),
      extras: new Uint32Array(buffer, this.#x.sigo_vt_buffer(handle, 1, 0), rows * EXTRA_WORDS),
      dirty: new Uint8Array(buffer, this.#x.sigo_vt_buffer(handle, 2, 0), rows),
    };
  }

  /** 取走自上次以来的事件（响铃、标题、OSC 52）。 */
  takeEvents(): VtEvent[] {
    const handle = this.#live();
    const length = this.#x.sigo_vt_events_len(handle);
    if (length === 0) return [];
    const bytes = new Uint8Array(
      this.#x.memory.buffer,
      this.#x.sigo_vt_events(handle),
      length,
    ).slice();
    this.#x.sigo_vt_events_clear(handle);
    const view = new DataView(bytes.buffer);
    const events: VtEvent[] = [];
    for (let at = 0; at + 6 <= length;) {
      const kind = bytes[at];
      const sub = bytes[at + 1] ?? 0;
      const size = view.getUint32(at + 2, true);
      const payload = bytes.subarray(at + 6, at + 6 + size);
      at += 6 + size;
      if (kind === 1) events.push({ kind: "bell" });
      else if (kind === 2) {
        this.#title = decoder.decode(payload);
        events.push({ kind: "title", title: this.#title });
      } else if (kind === 3)
        events.push({
          kind: "clipboard",
          target: CLIPBOARD_TARGETS[sub] ?? "standard",
          text: decoder.decode(payload),
        });
    }
    return events;
  }

  /** 程序用 OSC 0/2 设的标题（随事件更新；没设过为空串）。 */
  get title(): string {
    return this.#title;
  }

  /**
   * 历史第 `start` 行起（0 最旧）的 `count` 行，打包格式同屏幕。先读屏再读历史（两份 render_state 共用终端
   * 的脏标记，读历史前没读走的脏行会丢）。
   */
  history(start: number, count: number): VtHistory {
    const handle = this.#live();
    const chunks: { cells: Uint32Array; extras: Uint32Array; rows: number }[] = [];
    let cols = 0;
    let at = Math.max(0, Math.floor(start));
    let left = Math.max(0, Math.floor(count));
    while (left > 0) {
      const got = this.#x.sigo_vt_history(handle, at, left);
      if (got < 0) throw new Error("wasm 内存不足，读历史失败");
      if (got === 0) break;
      const buffer = this.#x.memory.buffer;
      cols =
        new Uint32Array(buffer, this.#x.sigo_vt_info(handle), INFO_WORDS)[INFO.historyCols] ?? 0;
      chunks.push({
        rows: got,
        cells: new Uint32Array(
          buffer,
          this.#x.sigo_vt_buffer(handle, 0, 1),
          got * cols * CELL_WORDS,
        ).slice(),
        extras: new Uint32Array(
          buffer,
          this.#x.sigo_vt_buffer(handle, 1, 1),
          got * EXTRA_WORDS,
        ).slice(),
      });
      at += got;
      left -= got;
    }
    const rows = chunks.reduce((sum, chunk) => sum + chunk.rows, 0);
    const cells = new Uint32Array(rows * cols * CELL_WORDS);
    const extras = new Uint32Array(rows * EXTRA_WORDS);
    let row = 0;
    for (const chunk of chunks) {
      cells.set(chunk.cells, row * cols * CELL_WORDS);
      extras.set(chunk.extras, row * EXTRA_WORDS);
      row += chunk.rows;
    }
    return { start: Math.max(0, Math.floor(start)), rows, cols, cells, extras };
  }

  /** 搜索屏幕与历史；空串清除。匹配按起点从新到旧，最多 `limit` 个。 */
  search(
    needle: string,
    { caseSensitive = false, limit = 1000 }: { caseSensitive?: boolean; limit?: number } = {},
  ): SearchResult {
    const handle = this.#live();
    const bytes = encoder.encode(needle);
    const cap = Math.max(0, Math.floor(limit));
    // 先取全部匹配再排序截断：库按页给出，不保证顺序。
    const needlePtr = bytes.byteLength > 0 ? this.#x.ghostty_wasm_alloc(bytes.byteLength) : 0;
    try {
      if (bytes.byteLength > 0)
        new Uint8Array(this.#x.memory.buffer, needlePtr, bytes.byteLength).set(bytes);
      const total = this.#x.sigo_vt_search(
        handle,
        needlePtr,
        bytes.byteLength,
        caseSensitive ? 1 : 0,
        0,
        0,
      );
      if (total < 0) throw new Error("搜索失败");
      if (total === 0) return { total: 0, matches: [] };
      const outLen = total * 4 * 4;
      const out = this.#x.ghostty_wasm_alloc(outLen);
      try {
        const again = this.#x.sigo_vt_search(
          handle,
          needlePtr,
          bytes.byteLength,
          caseSensitive ? 1 : 0,
          out,
          total,
        );
        const words = new Uint32Array(this.#x.memory.buffer, out, Math.max(0, again) * 4);
        const matches: SearchMatch[] = [];
        for (let index = 0; index + 4 <= words.length; index += 4)
          matches.push({
            start: { y: words[index] ?? 0, x: words[index + 1] ?? 0 },
            end: { y: words[index + 2] ?? 0, x: words[index + 3] ?? 0 },
          });
        matches.sort((a, b) => b.start.y - a.start.y || b.start.x - a.start.x);
        return { total, matches: matches.slice(0, cap) };
      } finally {
        this.#x.ghostty_wasm_free(out, outLen);
      }
    } finally {
      if (needlePtr !== 0) this.#x.ghostty_wasm_free(needlePtr, bytes.byteLength);
    }
  }

  free(): void {
    if (this.#handle === 0) return;
    this.#x.sigo_vt_free(this.#handle);
    this.#handle = 0;
    this.#release();
  }
}

/** 读屏结果里的光标。 */
export function frameCursor(info: Uint32Array): VtCursor {
  const flags = info[INFO.cursorFlags] ?? 0;
  return {
    x: info[INFO.cursorX] ?? 0,
    y: info[INFO.cursorY] ?? 0,
    inViewport: (flags & CURSOR.inViewport) !== 0,
    visible: (flags & CURSOR.visible) !== 0,
    blinking: (flags & CURSOR.blinking) !== 0,
    style: CURSOR_STYLES[info[INFO.cursorStyle] ?? 1] ?? "block",
  };
}

/** 读屏结果里某个 DEC 私有模式是否打开。 */
export function frameMode(info: Uint32Array, mode: TrackedMode): boolean {
  return ((info[INFO.modes] ?? 0) & (1 << TRACKED_MODES.indexOf(mode))) !== 0;
}

/**
 * 打包行的文字（测试与复制用），去掉行尾空白。`unwrap` 时软换行的行与下一行拼成一个逻辑行（同 core 的
 * `terminal.read`）。
 */
export function packedLines(
  cells: Uint32Array,
  extras: Uint32Array,
  cols: number,
  rows: number,
  { unwrap = false }: { unwrap?: boolean } = {},
): string[] {
  const lines: string[] = [];
  let carry: string | undefined;
  for (let y = 0; y < rows; y += 1) {
    const row = decodeExtras(extras, y * EXTRA_WORDS);
    const offset = y * cols * CELL_WORDS;
    if (unwrap && row.wrapped) {
      carry = (carry ?? "") + rawRowText(cells, cols, row, offset);
      continue;
    }
    lines.push(((carry ?? "") + rawRowText(cells, cols, row, offset)).trimEnd());
    carry = undefined;
  }
  if (carry !== undefined) lines.push(carry.trimEnd());
  return lines;
}
