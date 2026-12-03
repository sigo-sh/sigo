// 本地回看历史的主线程缓存（ADR-0028，SIGO-287）：历史不在屏幕 SAB 里，按页向解析 worker 要，
// 回来前视图先画空行，到了再整屏重画（与原 Host 镜像同一种「先空后补」）。
//
// 行号：0 是最旧的一行，与引擎的 `history(start)`、搜索坐标同一套。新输出只在末尾追加历史，已缓存的行号不变；
// 历史变短（清屏、重排）时整份作废。历史长到引擎上限后最旧的行会被裁掉、行号整体前移，这时无法从行数看出
// 挪了多少，缓存标为过期：照常拿旧内容先画，访问到的页重新要（不闪空白，下一帧对齐）。
import {
  CELL_WORDS,
  decodeExtras,
  EXTRA_WORDS,
  rowText,
  type RowExtras,
} from "@sigo/terminal-vt/layout";

/** 一页多少行。 */
export const HISTORY_PAGE_LINES = 128;
/** 缓存最多留这么多页（最近用过的优先）。 */
const MAX_PAGES = 120;

/** 一行历史：格子（cols × 4 个 u32）与解好的附加区。 */
export interface HistoryLine {
  readonly cols: number;
  readonly cells: Uint32Array;
  readonly extras: RowExtras;
}

/** 解析 worker 读回的一页（`LocalHistory` 的子集）。 */
export interface HistoryPage {
  readonly start: number;
  readonly rows: number;
  readonly cols: number;
  readonly cells: Uint32Array;
  readonly extras: Uint32Array;
  readonly scrollback: number;
  readonly held: boolean;
}

interface CachedPage {
  readonly lines: readonly HistoryLine[];
  /** 读回这页时的缓存代次；小于当前代次即过期（照常可读，访问时重新要）。 */
  readonly generation: number;
}

export interface HistoryCacheOptions {
  /** 向解析 worker 要 `[start, start + count)`。 */
  readonly fetch: (start: number, count: number) => Promise<HistoryPage>;
  /** 有页到了（视图要整屏重画）。 */
  readonly arrived: () => void;
  /** 历史长到这个行数后可能开始裁最旧的行。 */
  readonly trimFrom: number;
}

export class HistoryCache {
  readonly #options: HistoryCacheOptions;
  /** 页首行号 → 页；Map 顺序即最近使用顺序。 */
  readonly #pages = new Map<number, CachedPage>();
  /** 已发出、还没回的页首行号。 */
  readonly #requested = new Set<number>();
  #length = 0;
  #cols = 0;
  /** 作废一次加一：之前发出的请求回来时直接丢弃。 */
  #epoch = 0;
  /** 过期一次加一：已缓存的页访问时重新要。 */
  #generation = 0;

  constructor(options: HistoryCacheOptions) {
    this.#options = options;
  }

  get length(): number {
    return this.#length;
  }

  /**
   * 跟上 SAB 这一帧的历史行数与列数（每帧画面变了时调）。`changed` 为真表示这一帧有新输出：历史长到上限后
   * 新输出会挪动行号，旧缓存标为过期。
   */
  observe(length: number, cols: number, changed: boolean): void {
    if (cols !== this.#cols || length < this.#length) this.clear();
    else if (changed && length >= this.#options.trimFrom && this.#pages.size > 0)
      this.#generation += 1;
    this.#cols = cols;
    this.#length = length;
  }

  /** 整份作废（换了屏幕缓冲、重排、清屏）。 */
  clear(): void {
    this.#pages.clear();
    this.#requested.clear();
    this.#epoch += 1;
  }

  /** 第 `index` 行（0 最旧）；没缓存时为 undefined，并按页发一次读取。过期的页照常返回并重新要。 */
  line(index: number): HistoryLine | undefined {
    if (index < 0 || index >= this.#length) return undefined;
    const first = index - (index % HISTORY_PAGE_LINES);
    const page = this.#pages.get(first);
    if (page) {
      this.#pages.delete(first);
      this.#pages.set(first, page);
      if (page.generation < this.#generation) this.#request(first);
      return page.lines[index - first];
    }
    this.#request(first);
    return undefined;
  }

  /** 第 `index` 行的文字（去行尾空白）；没缓存时为 undefined 并发起读取。 */
  text(index: number): string | undefined {
    const line = this.line(index);
    return line && rowText(line.cells, line.cols, line.extras);
  }

  /** 只在已缓存的行里找唯一包含 `fragment` 的行，不发读取。 */
  findCached(fragment: string): number | undefined {
    if (!fragment.trim()) return undefined;
    let found: number | undefined;
    for (const [first, page] of this.#pages)
      for (const [offset, line] of page.lines.entries()) {
        if (!rowText(line.cells, line.cols, line.extras).includes(fragment)) continue;
        if (found !== undefined) return undefined;
        found = first + offset;
      }
    return found;
  }

  #request(first: number): void {
    if (this.#requested.has(first)) return;
    this.#requested.add(first);
    const epoch = this.#epoch;
    const generation = this.#generation;
    const count = Math.min(HISTORY_PAGE_LINES, this.#length - first);
    this.#options.fetch(first, count).then(
      (page) => {
        if (epoch !== this.#epoch) return;
        this.#requested.delete(first);
        // 同步输出压着发布时，读到的行号对不上画面：丢掉，下次访问再要。
        if (page.held || page.cols !== this.#cols) return;
        this.#store(first, page, generation);
        this.#options.arrived();
      },
      () => {
        if (epoch === this.#epoch) this.#requested.delete(first);
      },
    );
  }

  #store(first: number, page: HistoryPage, generation: number): void {
    const lines: HistoryLine[] = [];
    const rowWords = page.cols * CELL_WORDS;
    for (let row = 0; row < page.rows; row += 1)
      lines.push({
        cols: page.cols,
        cells: page.cells.subarray(row * rowWords, (row + 1) * rowWords),
        extras: decodeExtras(page.extras, row * EXTRA_WORDS),
      });
    this.#pages.delete(first);
    this.#pages.set(first, { lines, generation });
    for (const key of this.#pages.keys()) {
      if (this.#pages.size <= MAX_PAGES) break;
      this.#pages.delete(key);
    }
  }
}
