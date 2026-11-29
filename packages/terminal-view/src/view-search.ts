// 视图的回看搜索（SIGO-192）：关键词交给终端 Host 搜，视图只记匹配、当前项，把当前项滚进视口，
// 并把落在视口里的匹配换成渲染器图层用的视口坐标。
import type { TerminalRange, TerminalSearchState, TerminalViewHost } from "./view-api.ts";

/** 输出继续时，回看搜索隔这么久重搜一次（Host 侧同一关键词保留已有结果，只补新内容）。 */
const SEARCH_REFRESH_MS = 200;

export const EMPTY_SEARCH: TerminalSearchState = { query: "", total: 0, index: null };

interface SearchSession {
  readonly query: string;
  total: number;
  matches: readonly TerminalRange[];
  index: number | null;
  /** 防止旧请求的结果盖掉新的。 */
  generation: number;
}

export interface SearchHooks {
  readonly host: TerminalViewHost | undefined;
  disposed(): boolean;
  /** 视口：整行偏移、亚行小数、行列与镜像的历史行数。 */
  offset(): number;
  fraction(): number;
  rows(): number;
  cols(): number;
  scrollbackLength(): number;
  /** 停掉缓动并滚到这个整行偏移。 */
  jump(offset: number): void;
  /** 搜索状态变了（图层、重画与 search 事件）。 */
  changed(state: TerminalSearchState): void;
}

export class ViewSearch {
  readonly #hooks: SearchHooks;
  #search: SearchSession | null = null;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #generation = 0;

  constructor(hooks: SearchHooks) {
    this.#hooks = hooks;
  }

  get active(): boolean {
    return this.#search !== null;
  }

  async search(query: string): Promise<TerminalSearchState> {
    const host = this.#hooks.host;
    if (!query || !host) {
      this.clear();
      return { query, total: 0, index: null };
    }
    const generation = ++this.#generation;
    const outcome = await host.search(query);
    if (this.#hooks.disposed() || generation !== this.#generation)
      return this.#state() ?? { query, total: 0, index: null };
    this.#search = {
      query,
      total: outcome?.total ?? 0,
      matches: outcome?.matches ?? [],
      index: outcome?.matches.length ? 0 : null,
      generation,
    };
    this.#reveal();
    return this.#changed();
  }

  step(direction: 1 | -1): TerminalSearchState {
    const search = this.#search;
    if (!search || !search.matches.length) return this.#state() ?? EMPTY_SEARCH;
    const count = search.matches.length;
    search.index = ((search.index ?? -direction) + direction + count) % count;
    this.#reveal();
    return this.#changed();
  }

  clear(): void {
    this.#generation += 1;
    clearTimeout(this.#timer);
    if (!this.#search) return;
    this.#search = null;
    void this.#hooks.host?.search("");
    this.#changed();
  }

  /** 视图销毁：停掉待发的重搜。 */
  dispose(): void {
    clearTimeout(this.#timer);
  }

  #state(): TerminalSearchState | null {
    const search = this.#search;
    return search && { query: search.query, total: search.total, index: search.index };
  }

  #changed(): TerminalSearchState {
    const state = this.#state() ?? EMPTY_SEARCH;
    this.#hooks.changed(state);
    return state;
  }

  /** 当前项不在视口里时滚过去，放在视口中间（Ghostty 的「需要时才滚」）。 */
  #reveal() {
    const search = this.#search;
    const match = search?.index !== null && search ? search.matches[search.index] : undefined;
    if (!match) return;
    const hooks = this.#hooks;
    const scrollback = hooks.scrollbackLength();
    const rows = hooks.rows();
    const top = scrollback - hooks.offset();
    if (match.start.row >= top && match.end.row < top + rows && hooks.fraction() === 0) return;
    hooks.jump(Math.floor(rows / 2) - match.start.row + scrollback);
  }

  /** 输出继续：隔一会儿按同一关键词重搜，当前项尽量留在同一个匹配上。 */
  scheduleRefresh(): void {
    if (this.#timer !== undefined) return;
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      const search = this.#search;
      const host = this.#hooks.host;
      if (!search || !host || this.#hooks.disposed()) return;
      const generation = search.generation;
      const current = search.index !== null ? search.matches[search.index] : undefined;
      void host.search(search.query).then((outcome) => {
        if (
          !outcome ||
          this.#hooks.disposed() ||
          this.#search !== search ||
          search.generation !== generation
        )
          return;
        search.total = outcome.total;
        search.matches = outcome.matches;
        const kept = current
          ? outcome.matches.findIndex(
              (match) =>
                match.start.row === current.start.row && match.start.col === current.start.col,
            )
          : -1;
        search.index = kept >= 0 ? kept : outcome.matches.length ? 0 : null;
        this.#changed();
      });
    }, SEARCH_REFRESH_MS);
  }

  /** 落在视口里的匹配（视口坐标），当前项单独标出。 */
  viewportMatches(): { spans: Uint32Array; active: number } | null {
    const search = this.#search;
    if (!search?.matches.length) return null;
    const shift = this.#hooks.offset() - this.#hooks.scrollbackLength();
    const last = this.#hooks.rows() - 1;
    const cols = this.#hooks.cols();
    const words: number[] = [];
    let active = -1;
    search.matches.forEach((match, index) => {
      const startRow = match.start.row + shift;
      const endRow = match.end.row + shift;
      if (endRow < 0 || startRow > last) return;
      if (index === search.index) active = words.length / 4;
      words.push(
        Math.max(0, startRow),
        startRow < 0 ? 0 : match.start.col,
        Math.min(last, endRow),
        endRow > last ? cols - 1 : match.end.col,
      );
    });
    return words.length ? { spans: Uint32Array.from(words), active } : null;
  }
}
