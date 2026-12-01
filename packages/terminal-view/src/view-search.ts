// 视图的回看搜索（SIGO-192）：关键词交给终端 Host 搜，视图只记匹配、当前项，把当前项滚进视口，
// 并把落在视口里的匹配换成渲染器图层用的视口坐标。
import type {
  TerminalRange,
  TerminalSearchState,
  TerminalViewHost,
  TerminalViewSearchOptions,
} from "./view-api.ts";

/** 持续输出时合并这段时间内的重搜请求。 */
const SEARCH_REFRESH_MS = 200;
const EMPTY_RANGE = { start: 0, end: 0 };
const EMPTY_SEARCH: TerminalSearchState = {
  query: "",
  total: 0,
  index: null,
  status: "idle",
  range: EMPTY_RANGE,
};

interface SearchSession {
  readonly query: string;
  readonly options: TerminalViewSearchOptions | undefined;
  readonly controller: AbortController;
  matches: readonly TerminalRange[];
  state: TerminalSearchState;
  pending: boolean;
  dirty: boolean;
}

function sameMatch(left: TerminalRange, right: TerminalRange): boolean {
  return (
    left.start.row === right.start.row &&
    left.start.col === right.start.col &&
    left.end.row === right.end.row &&
    left.end.col === right.end.col
  );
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

  constructor(hooks: SearchHooks) {
    this.#hooks = hooks;
  }

  get active(): boolean {
    return this.#search !== null;
  }

  get hasMatch(): boolean {
    return this.#search?.state.index != null;
  }

  get available(): boolean {
    const host = this.#hooks.host;
    return !this.#hooks.disposed() && !!host && (host.searchAvailable?.() ?? true);
  }

  async search(query: string, options?: TerminalViewSearchOptions): Promise<TerminalSearchState> {
    if (!query) {
      this.clear();
      return EMPTY_SEARCH;
    }
    return this.#load(this.#begin(query, options, "loading"));
  }

  updateAvailability(): void {
    const session = this.#search;
    if (!session) return;
    if (!this.available) {
      this.#begin(session.query, session.options, "unavailable");
      return;
    }
    if (session.state.status === "unavailable") {
      session.state = { ...session.state, status: "loading" };
      this.#changed();
    }
    this.scheduleRefresh();
  }

  #begin(
    query: string,
    options: TerminalViewSearchOptions | undefined,
    status: "loading" | "unavailable",
  ): SearchSession {
    this.#cancel();
    const session: SearchSession = {
      query,
      options,
      controller: new AbortController(),
      matches: [],
      state: { ...EMPTY_SEARCH, query, status },
      pending: false,
      dirty: false,
    };
    this.#search = session;
    this.#changed();
    return session;
  }

  async #load(session: SearchSession): Promise<TerminalSearchState> {
    const signal = session.controller.signal;
    const host = this.available ? this.#hooks.host : undefined;
    session.pending = true;
    session.dirty = false;
    const outcome = host
      ? await Promise.resolve()
          .then(() => (signal.aborted ? null : host.search(session.query, session.options, signal)))
          .catch(() => null)
      : null;
    if (signal.aborted || this.#hooks.disposed()) return this.#state();
    session.pending = false;

    const status = this.available
      ? (outcome?.status ?? (outcome ? "ready" : "error"))
      : "unavailable";
    const matches = status === "ready" ? (outcome?.matches ?? []) : [];
    const range =
      status === "ready" ? (outcome?.range ?? { start: 0, end: matches.length }) : EMPTY_RANGE;
    const oldIndex = session.state.index;
    const previous =
      oldIndex === null ? undefined : session.matches[oldIndex - session.state.range.start];
    const kept = previous ? matches.findIndex((match) => sameMatch(match, previous)) : -1;
    session.matches = matches;
    session.state = {
      query: session.query,
      status,
      total: status === "ready" ? (outcome?.total ?? 0) : 0,
      range,
      index: matches.length ? range.start + Math.max(0, kept) : null,
    };
    if (oldIndex === null || kept < 0) this.#reveal();
    const state = this.#changed();
    if (session.dirty) this.scheduleRefresh();
    return state;
  }

  step(direction: 1 | -1): TerminalSearchState {
    const search = this.#search;
    if (!search || search.state.index === null) return this.#state();
    const { start, end } = search.state.range;
    const count = end - start;
    search.state = {
      ...search.state,
      index: start + ((search.state.index - start + direction + count) % count),
    };
    this.#reveal();
    return this.#changed();
  }

  clear(): void {
    this.#reset(true);
  }

  resetForScreen(): void {
    const search = this.#search;
    if (search) void this.search(search.query, search.options);
  }

  /** 视图销毁：清理 Host 缓存，释放查询回执和待发重搜。 */
  dispose(): void {
    this.#reset(false);
  }

  #reset(notify: boolean): void {
    if (!this.#search) return;
    this.#cancel();
    if (notify) this.#changed();
    const host = this.#hooks.host;
    if (!host) return;
    // 发出清理再立即释放本地回执，清理本身不需要等待。
    const clear = new AbortController();
    try {
      void host.search("", undefined, clear.signal).catch(() => undefined);
    } catch {
      // 端口已关时，订阅会随连接回收。
    } finally {
      clear.abort();
    }
  }

  #cancel(): void {
    this.#search?.controller.abort();
    this.#search = null;
    clearTimeout(this.#timer);
    this.#timer = undefined;
  }

  #state(): TerminalSearchState {
    return this.#search?.state ?? EMPTY_SEARCH;
  }

  #changed(): TerminalSearchState {
    const state = this.#state();
    this.#hooks.changed(state);
    return state;
  }

  /** 当前项不在视口里时滚过去，放在视口中间。 */
  #reveal() {
    const search = this.#search;
    if (!search || search.state.index === null) return;
    const match = search.matches[search.state.index - search.state.range.start];
    if (!match) return;
    const hooks = this.#hooks;
    const scrollback = hooks.scrollbackLength();
    const rows = hooks.rows();
    const top = scrollback - hooks.offset();
    if (match.start.row >= top && match.end.row < top + rows && hooks.fraction() === 0) return;
    hooks.jump(Math.floor(rows / 2) - match.start.row + scrollback);
  }

  /** 输出继续时合并刷新。前一次请求未返时，记下这一轮输出，在收到回执后再查。 */
  scheduleRefresh(): void {
    const search = this.#search;
    if (!search || !this.available || this.#timer !== undefined) return;
    if (search.pending) {
      search.dirty = true;
      return;
    }
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      if (!search.controller.signal.aborted && !this.#hooks.disposed()) void this.#load(search);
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
      if (index + search.state.range.start === search.state.index) active = words.length / 4;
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
