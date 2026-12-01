// 视图的回看搜索（SIGO-192）：关键词交给终端 Host 搜，视图只记匹配、当前项，把当前项滚进视口，
// 并把落在视口里的匹配换成渲染器图层用的视口坐标。
import type {
  TerminalRange,
  TerminalSearchState,
  TerminalViewHost,
  TerminalViewSearchOptions,
  TerminalViewSearchPage,
} from "./view-api.ts";

/** 持续输出时合并这段时间内的重搜请求。 */
const SEARCH_REFRESH_MS = 200;
const SEARCH_DISPLAY_WAIT_MS = 2_000;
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
  recovering: boolean;
  matches: readonly TerminalRange[];
  snapshot: string | undefined;
  isCurrent: (() => boolean) | undefined;
  state: TerminalSearchState;
  pending: boolean;
  dirty: boolean;
  invalidated: boolean;
}

function sameLegacyMatch(left: TerminalRange, right: TerminalRange): boolean {
  return (
    left.start.row === right.start.row &&
    left.start.col === right.start.col &&
    left.end.row === right.end.row &&
    left.end.col === right.end.col
  );
}

function retainedLegacyIndex(
  previous: readonly TerminalRange[],
  next: readonly TerminalRange[],
  index: number,
): number {
  const selected = previous[index];
  if (!selected) return -1;
  if (
    previous.length === next.length &&
    previous.every((match, at) => {
      const current = next[at];
      return current !== undefined && sameLegacyMatch(match, current);
    })
  )
    return index;

  let occurrence = previous
    .slice(0, index + 1)
    .filter((match) => sameLegacyMatch(match, selected)).length;
  for (const [at, match] of next.entries()) {
    if (!sameLegacyMatch(match, selected)) continue;
    occurrence--;
    if (occurrence === 0) return at;
  }
  return -1;
}

function waitForDisplay(signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, SEARCH_REFRESH_MS);
    signal.addEventListener("abort", finish, { once: true });
  });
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
    recovering = false,
  ): SearchSession {
    this.#cancel();
    const session: SearchSession = {
      query,
      options,
      controller: new AbortController(),
      recovering,
      matches: [],
      snapshot: undefined,
      isCurrent: undefined,
      state: { ...EMPTY_SEARCH, query, status },
      pending: false,
      dirty: false,
      invalidated: false,
    };
    this.#search = session;
    this.#changed();
    return session;
  }

  async #load(
    session: SearchSession,
    page?: TerminalViewSearchPage,
    moving = false,
    waitUntil = performance.now() + SEARCH_DISPLAY_WAIT_MS,
  ): Promise<TerminalSearchState> {
    const signal = session.controller.signal;
    const host = this.available ? this.#hooks.host : undefined;
    clearTimeout(this.#timer);
    this.#timer = undefined;
    session.pending = true;
    session.dirty = false;
    const outcome = host
      ? await Promise.resolve()
          .then(() =>
            signal.aborted ? null : host.search(session.query, session.options, signal, page),
          )
          .catch(() => null)
      : null;
    if (signal.aborted || this.#hooks.disposed()) return this.#state();
    session.pending = false;

    // 输出先于回执到达时，页的序号与视图坐标都可能过期。
    if (outcome?.status === "pending") {
      if (performance.now() >= waitUntil) return this.#refreshError(session);
      session.pending = true;
      session.state = { ...session.state, waitingForScreen: true };
      this.#changed();
      await waitForDisplay(signal);
      if (signal.aborted || this.#hooks.disposed()) return this.#state();
      return this.#load(session, page, moving, waitUntil);
    }
    const range = outcome?.range ?? { start: 0, end: outcome?.matches.length ?? 0 };
    const ready = outcome && !outcome.status;
    const current = ready ? outcome.isCurrent?.() : undefined;
    if (
      outcome?.status === "stale" ||
      (ready &&
        (current === false ||
          (current === undefined && session.dirty && (page || outcome.snapshot))))
    )
      return session.recovering
        ? this.#refreshError(session)
        : this.#load(this.#begin(session.query, session.options, "loading", true));

    const validPage =
      !page ||
      (outcome?.snapshot === page.snapshot &&
        outcome.total === session.state.total &&
        range.start <= page.index &&
        page.index < range.end);
    const status = !this.available
      ? "unavailable"
      : ready && validPage
        ? "ready"
        : outcome?.status === "unavailable"
          ? "unavailable"
          : "error";
    if (moving && status === "error" && page) {
      session.state = {
        ...session.state,
        status: "page-error",
        targetIndex: page.index,
        waitingForScreen: undefined,
      };
      return this.#changed();
    }

    const queuedIndex =
      !moving && session.state.status === "page-loading" ? session.state.targetIndex : undefined;
    if (status === "ready" && queuedIndex !== undefined && outcome?.snapshot)
      return this.#load(session, { index: queuedIndex, snapshot: outcome.snapshot }, true);

    const matches = status === "ready" ? (outcome?.matches ?? []) : [];
    const oldIndex = session.state.index;
    const kept =
      !session.snapshot && !outcome?.snapshot && oldIndex !== null
        ? retainedLegacyIndex(session.matches, matches, oldIndex - session.state.range.start)
        : -1;
    session.matches = matches;
    session.snapshot = status === "ready" ? outcome?.snapshot : undefined;
    session.isCurrent = status === "ready" ? outcome?.isCurrent : undefined;
    session.invalidated = false;
    if (current) session.dirty = false;
    session.state = {
      query: session.query,
      status,
      total: status === "ready" ? (outcome?.total ?? 0) : 0,
      range: status === "ready" ? range : EMPTY_RANGE,
      index: matches.length ? (page?.index ?? range.start + Math.max(0, kept)) : null,
      ...(session.snapshot && { paged: true }),
      ...(!page && session.recovering && status === "ready" && { refreshed: true }),
    };
    if (status === "ready") session.recovering = false;
    if (moving || (!page && kept < 0)) this.#reveal();
    const state = this.#changed();
    if (session.dirty) this.#schedule(session);
    return state;
  }

  #refreshError(session: SearchSession): TerminalSearchState {
    session.pending = false;
    session.matches = [];
    session.snapshot = undefined;
    session.isCurrent = undefined;
    session.state = { ...EMPTY_SEARCH, query: session.query, status: "refresh-error" };
    return this.#changed();
  }

  step(direction: 1 | -1): TerminalSearchState {
    const search = this.#search;
    if (!search || search.state.index === null || search.state.status === "page-loading")
      return this.#state();
    const { start, end } = search.state.range;
    if (search.snapshot) {
      const { index, total } = search.state;
      const next = (index + direction + total) % total;
      if (search.invalidated || search.isCurrent?.() === false || next < start || next >= end)
        return this.#move(search, next, search.snapshot);
      search.state = {
        ...search.state,
        index: next,
        status: "ready",
        targetIndex: undefined,
        refreshed: undefined,
      };
      this.#reveal();
      return this.#changed();
    }
    const count = end - start;
    search.state = {
      ...search.state,
      index: start + ((search.state.index - start + direction + count) % count),
    };
    this.#reveal();
    return this.#changed();
  }

  retryPage(): void {
    const search = this.#search;
    if (
      search?.snapshot &&
      search.state.status === "page-error" &&
      search.state.targetIndex !== undefined
    )
      this.#move(search, search.state.targetIndex, search.snapshot);
  }

  #move(session: SearchSession, index: number, snapshot: string): TerminalSearchState {
    session.state = { ...session.state, status: "page-loading", targetIndex: index };
    const state = this.#changed();
    // 已有后台刷新时，由刷新后的调度尝试这一步，保持同一个只读目标。
    if (!session.pending) void this.#load(session, { index, snapshot }, true);
    return state;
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
    if (!search || !this.available) return;
    search.dirty = true;
    if (search.snapshot) search.invalidated = true;
    if (
      search.state.status === "page-error" ||
      search.state.status === "refresh-error" ||
      search.state.status === "error"
    )
      return;
    if (!search.pending) this.#schedule(search);
  }

  #schedule(search: SearchSession): void {
    if (this.#timer !== undefined) return;
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      if (search.controller.signal.aborted || this.#hooks.disposed()) return;
      const moving = search.state.status === "page-loading";
      const index = moving ? search.state.targetIndex : search.state.index;
      const page =
        search.snapshot && index != null ? { snapshot: search.snapshot, index } : undefined;
      void this.#load(search, page, moving);
    }, SEARCH_REFRESH_MS);
  }

  /** 落在视口里的匹配（视口坐标），当前项单独标出。 */
  viewportMatches(): { spans: Uint32Array; active: number } | null {
    const search = this.#search;
    if (!search?.matches.length || search.invalidated || search.isCurrent?.() === false)
      return null;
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
