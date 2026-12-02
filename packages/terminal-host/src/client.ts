import {
  MAX_TERMINAL_SEARCH_QUERY,
  TERMINAL_RESUME_ID_MAX,
  terminalHostGreetingSchema,
  terminalHostMessageSchema,
  type TerminalHostGreeting,
  type TerminalHostMessage,
  type TerminalHostRequest,
  type ScreenControlVersion,
  type ScreenTakeResult,
  type TerminalKeyEvent,
  type TerminalMouseEvent,
  type TerminalSelectEvent,
  type TerminalSearchOptions,
} from "./contract.ts";
import {
  ALTERNATE_SCREEN_BIT,
  decodeHostFrame,
  ScreenFrameError,
  type ExtraFrame,
  type HistoryFrame,
  type HostFrame,
  type ScreenCell,
  type ScreenFrame,
} from "./frame.ts";

export {
  TERMINAL_KEY_MODS,
  type TerminalHostSelection,
  type TerminalKeyEvent,
  type TerminalMouseEvent,
  type TerminalSelectEvent,
  type TerminalSearchOptions,
  type TerminalSearchPage,
  type TerminalSearchRange,
} from "./contract.ts";
export type { ExtraFrame, ImagePlacement } from "./frame.ts";
export {
  HISTORY_PAGE_LINES,
  ScreenMirror,
  type MirrorCell,
  type MirrorImage,
  type MirrorImages,
  type MirrorColors,
  type ScreenMirrorOptions,
} from "./mirror.ts";

// 渲染端（浏览器环境）接终端 Host 端口的流程，React-free。端口由桌面 preload 转进页面（ADR-0017）。

/** 渲染端那一头：DOM 的 `MessagePort`（测试里是 Node 的 `MessagePort`，两者都有这些成员）。 */
export interface TerminalHostClientPort {
  addEventListener(type: "message", listener: (event: Event) => void): void;
  removeEventListener(type: "message", listener: (event: Event) => void): void;
  start(): void;
  postMessage(message: unknown): void;
}

export interface ReceiveGreetingOptions {
  /** 等握手最多这么久；Host 进程在启动时加载原生模块，正常在几十毫秒内回。 */
  timeoutMs?: number;
}

/**
 * 等端口上的首条消息（Host 握手）并按线上结构校验。不合规或超时都折成 `unavailable`，不抛错：
 * 终端照常走现有链路。订阅与差分帧由 SIGO-179 起接在同一条端口上。
 */
export function receiveTerminalHostGreeting(
  port: TerminalHostClientPort,
  { timeoutMs = 5_000 }: ReceiveGreetingOptions = {},
): Promise<TerminalHostGreeting> {
  return new Promise((resolve) => {
    const finish = (greeting: TerminalHostGreeting) => {
      clearTimeout(timer);
      port.removeEventListener("message", listener);
      resolve(greeting);
    };
    const listener = (event: Event) => {
      const greeting = terminalHostGreetingSchema.safeParse(
        "data" in event ? event.data : undefined,
      );
      finish(
        greeting.success
          ? greeting.data
          : { kind: "unavailable", reason: `终端 Host 握手不合规：${greeting.error.message}` },
      );
    };
    const timer = setTimeout(() => {
      finish({ kind: "unavailable", reason: `终端 Host ${timeoutMs}ms 内没有回握手` });
    }, timeoutMs);
    port.addEventListener("message", listener);
    port.start();
  });
}

/** 订阅结束的原因（见 `terminalEndReasonSchema`）；`invalid` 是本端收到不合规的帧后主动退订。 */
export type TerminalSubscriptionEnd =
  | Extract<TerminalHostMessage, { kind: "end" }>["reason"]
  | "invalid";

export interface TerminalSubscriptionHandlers {
  /**
   * 一份已解码的差分帧（尺寸帧、整屏快照或增量），按 Host 发出的顺序；`bytes` 是帧的线上字节数，
   * `buffer` 是原始帧字节（回调之后不再使用，接收方可以转移它，例如交给渲染 Worker，SIGO-182）。
   * `searchChanged` 表示本帧改变可搜索内容或坐标。
   */
  frame(frame: ScreenFrame, bytes: number, buffer: ArrayBuffer, searchChanged: boolean): void;
  /** 恢复后只用匹配世代的快照确认活动屏模式；null 表示本订阅已耗尽世代号。 */
  modeSnapshotExpected?(resumeId: number | null): void;
  /**
   * 一份历史帧（SIGO-181）。给了这个回调才向 Host 要历史帧；与屏幕帧按 Host 发出的顺序交错到达。
   */
  history?(frame: HistoryFrame, bytes: number): void;
  /**
   * 附加内容帧（SIGO-193）：kitty 图片的放置与像素、OSC 52 剪贴板写入。给了这个回调才向 Host 要附加内容
   * （屏幕帧与历史帧随之带链接区段）。
   */
  extra?(frame: ExtraFrame, bytes: number): void;
  /** 订阅结束，之后不再有帧。 */
  end(reason: TerminalSubscriptionEnd): void;
  /** 接管通道建立了、被 core 拒绝或断了（SIGO-180）。 */
  control?(state: TerminalControlState): void;
  /** `seq` 那段输入已写进 core；`at` 是写完时的墙钟毫秒（SIGO-180）。 */
  written?(seq: number, at: number, requestId?: number): void;
  /** `seq` 那段输入没有发出（SIGO-180）。 */
  unsent?(seq: number, requestId?: number): void;
  unknown?(seq: number, requestId?: number): void;
  screenTake?(requestId: number, result: ScreenTakeResult): void;
  /** 当前订阅开始提供只读搜索扩展。 */
  searchReady?(): void;
}

/** 接管通道的状态（见 `terminalControlStateSchema`）。 */
export type TerminalControlState = Extract<TerminalHostMessage, { kind: "control" }>["state"];

export interface TerminalSubscriptionOptions {
  /**
   * 开节拍（SIGO-181）：收到帧后在下一个显示帧调 `tick`，由它向 Host 发 `ready`，Host 每个 `ready` 最多推一批帧，
   * 渲染端帧率就是推帧的上限。传 `requestAnimationFrame` 一类的调度函数；省略时按 Host 的固定间隔合并。
   */
  schedule?: (tick: () => void) => void;
}

/**
 * 一条订阅：调用它取消（取消后不再回调），另有暂停、恢复与拉取历史（SIGO-181），以及在同一条端口上
 * 接管与输入（SIGO-180）。这些请求与订阅按发出顺序到 Host，所以「接管 + 这次按键」可以连着发，不等任何回执；
 * Host 在同一条 core 连接上按序写出。
 */
export type TerminalSubscription = (() => void) & {
  /** 窗格隐藏：Host 照常维护状态但不推帧。 */
  pause(): void;
  /** 窗格显示：Host 先推整屏快照与历史重来。 */
  resume(): void;
  /** 拉取序号 `first` 起的 `count` 行历史（Host 以页帧回，交给 `history` 回调）。 */
  requestHistory(first: number, count: number): void;
  /** 以这个网格接管（core 调整 PTY 尺寸）；已接管时只改尺寸。 */
  take(
    grid: { readonly cols: number; readonly rows: number },
    screen?: ScreenControlVersion,
  ): number | undefined;
  /** 写一段普通输入，结果经 `written` / `unsent` 按序号异步报回。 */
  input(data: Uint8Array): number;
  /** 只有当前订阅明确支持且已发接管时才投递粘贴，返回输入序号。 */
  guardedPaste?(data: Uint8Array, bracketed: boolean): number | undefined;
  legacyEditingSupported?(): boolean;
  /** 当前订阅通过本机 socket 直接连接目标 core。缺路由通告时不启用同机手势。 */
  isDirect?(): boolean;
  attachmentProof?(): string | undefined;
  /**
   * 写一次语义化按键（SIGO-186），由 Host 按终端此刻的模式编码；与 `input` 共用序号，结果同样按序号报回
   * （不产生输出的按键也报 `written`）。
   */
  key(event: TerminalKeyEvent): number;
  /** 写一次语义化鼠标事件（SIGO-186），规则同 `key`。 */
  mouse(event: TerminalMouseEvent): number;
  /** 接管中改 PTY 尺寸。 */
  resize(grid: { readonly cols: number; readonly rows: number }): void;
  /** 接管中报焦点。 */
  focus(focused: boolean): void;
  /** 放开接管。 */
  release(): void;
  /**
   * 选区手势（SIGO-192）：Host 用 libghostty-vt 算此刻的选区（行是历史序号）；松开时带复制文字。
   * 订阅已结束时兑现为 null。
   */
  select(event: TerminalSelectEvent): Promise<TerminalSelectResult | null>;
  /** 回看搜索（SIGO-192）：空串结束搜索。订阅已结束时兑现为 null。 */
  search(
    query: string,
    options?: TerminalSearchOptions,
    signal?: AbortSignal,
  ): Promise<TerminalSearchResult | null>;
  /** 仅在当前订阅通告搜索扩展后开启搜索界面。 */
  searchAvailable?(): boolean;
  /** 本窗格格子的设备像素（SIGO-193）：kitty 图片按它换算，接管时 Host 经 FACTS 告诉 core。 */
  cell(width: number, height: number): void;
};

/** 选区手势的结果（SIGO-192）。 */
export type TerminalSelectResult = Omit<
  Extract<TerminalHostMessage, { kind: "selection" }>,
  "kind" | "id" | "seq"
>;

/** 回看搜索的结果（SIGO-192）。 */
export type TerminalSearchResult = Omit<
  Extract<TerminalHostMessage, { kind: "matches" }>,
  "kind" | "id" | "seq"
> & {
  /** 分页回执必须在这条订阅的同一画面仍有效时才使用。 */
  readonly isCurrent?: () => boolean;
};

type SearchDisplay = Extract<TerminalHostMessage, { kind: "search-display" }>;
const STALE_SEARCH: TerminalSearchResult = { status: "stale", total: 0, matches: [] };

function copyInput(bytes: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return buffer;
}

/**
 * 在 Host 端口上订阅一个终端（observe）。同一条端口可以同时有多个订阅，各自以随机 id 区分。
 * 返回取消函数（带暂停、恢复与拉历史）：取消后不再回调。帧按外部输入校验，不合规时退订并以 `invalid` 结束。
 */
export function subscribeTerminal(
  port: TerminalHostClientPort,
  terminal: { readonly coreId: string; readonly address: string },
  handlers: TerminalSubscriptionHandlers,
  { schedule }: TerminalSubscriptionOptions = {},
): TerminalSubscription {
  const id = crypto.randomUUID();
  let open = true;
  let paused = false;
  let resumeId = 0;
  let ticking = false;
  let seq = 0;
  let requestId = 0;
  let nextTakeId = 0;
  let takeId: number | undefined;
  let guardedPasteReady = false;
  let legacyEditReady = false;
  let direct = false;
  let attachmentProof: string | undefined;
  let searchReady = false;
  let searchPaging = false;
  let appliedFrames = 0;
  let alternateScreen = false;
  let screenCols = 0;
  let screenHeight = 0;
  const screenRows: (readonly ScreenCell[])[] = [];
  let displayRevision: number | undefined;
  let displayChanged = false;
  let displayWaiting: SearchDisplay | undefined;
  let displayResumeId: number | null = 0;
  const updateSearchScreen = (frame: ScreenFrame) => {
    const nextAlternate =
      frame.kind === "size" ? alternateScreen : (frame.modes & ALTERNATE_SCREEN_BIT) !== 0;
    let changed =
      frame.kind !== "delta" ||
      frame.cols !== screenCols ||
      frame.rows !== screenHeight ||
      alternateScreen !== nextAlternate;
    if (changed) screenRows.length = 0;
    screenCols = frame.cols;
    screenHeight = frame.rows;
    alternateScreen = nextAlternate;
    if (frame.kind === "size") return true;
    for (const line of frame.lines) {
      const previous = screenRows[line.y];
      changed ||=
        !previous ||
        line.cells.some((cell, col) => {
          const old = previous[col];
          return !old || old.width !== cell.width || old.text !== cell.text;
        });
      screenRows[line.y] = line.cells;
    }
    return changed;
  };
  /** 选区与搜索的请求序号与等结果的回调（SIGO-192）；订阅结束时全部以 null 兑现。 */
  let query = 0;
  // 两类只读查询分开收结果：回调按消息类型收窄，不用把联合类型断言成调用方要的那一种。
  const selections = new Map<number, (result: TerminalSelectResult | null) => void>();
  const matches = new Map<number, (result: TerminalSearchResult | null) => void>();
  const waitingForDisplay = new Map<number, TerminalSearchResult>();
  const settleQueries = () => {
    for (const resolve of selections.values()) resolve(null);
    for (const resolve of matches.values()) resolve(null);
    selections.clear();
    matches.clear();
    waitingForDisplay.clear();
  };
  const deliverSearch = (seq: number, result: TerminalSearchResult) => {
    const finish = matches.get(seq);
    if (!finish) return;
    const revision = result.display;
    if (revision === undefined) return finish(result);
    if (
      paused ||
      (displayRevision !== undefined &&
        (revision < displayRevision || (revision === displayRevision && displayChanged)))
    )
      return finish(STALE_SEARCH);
    if (revision === displayRevision) {
      const isCurrent = () =>
        open && searchPaging && !paused && !displayChanged && revision === displayRevision;
      return finish({ ...result, isCurrent });
    }
    waitingForDisplay.set(seq, result);
  };
  const applyDisplay = () => {
    const marker = displayWaiting;
    if (!marker || marker.frames > appliedFrames) return;
    displayWaiting = undefined;
    if (marker.frames !== appliedFrames || marker.resumeId !== displayResumeId || paused) return;
    if (displayRevision !== undefined && marker.revision <= displayRevision) return;
    displayRevision = marker.revision;
    displayChanged = false;
    for (const [seq, result] of waitingForDisplay) deliverSearch(seq, result);
  };
  const request = (message: TerminalHostRequest) => port.postMessage(message);
  const finish = (reason: TerminalSubscriptionEnd) => {
    if (!open) return;
    open = false;
    port.removeEventListener("message", listener);
    settleQueries();
    handlers.end(reason);
  };
  // 一个显示帧里收到的多份帧只回一次 ready：Host 那边每个 ready 最多推一批。
  const scheduleReady = () => {
    if (!schedule || ticking) return;
    ticking = true;
    schedule(() => {
      ticking = false;
      if (open) request({ kind: "ready", id });
    });
  };
  const listener = (event: Event) => {
    const message = terminalHostMessageSchema.safeParse("data" in event ? event.data : undefined);
    if (!open || !message.success || message.data.id !== id) return;
    const { data } = message;
    switch (data.kind) {
      case "route":
        direct = data.direct;
        attachmentProof = data.direct ? data.proof : undefined;
        return;
      case "guarded-paste-ready":
        guardedPasteReady = true;
        return;
      case "legacy-edit-ready":
        legacyEditReady = true;
        return;
      case "search-ready":
        searchReady = true;
        searchPaging = data.paging === true && !!handlers.history;
        return handlers.searchReady?.();
      case "search-display":
        if (searchPaging && data.resumeId === displayResumeId && !paused) {
          displayWaiting = data;
          applyDisplay();
        }
        return;
      case "end":
        return finish(data.reason);
      case "control":
        // 收、发是独立队列。先前通道的回执可能晚于下一次 take 被本端送出。
        if (data.takeId !== takeId) return;
        if (data.state !== "active") takeId = undefined;
        return handlers.control?.(data.state);
      case "written":
        return data.requestId === undefined
          ? handlers.written?.(data.seq, data.at)
          : handlers.written?.(data.seq, data.at, data.requestId);
      case "unsent":
        return data.requestId === undefined
          ? handlers.unsent?.(data.seq)
          : handlers.unsent?.(data.seq, data.requestId);
      case "unknown":
        return handlers.unknown?.(data.seq, data.requestId);
      case "screen-take":
        return handlers.screenTake?.(data.requestId, data.result);
      case "selection": {
        const { kind: _kind, id: _id, seq: answered, ...result } = data;
        const resolve = selections.get(answered);
        selections.delete(answered);
        return resolve?.(result);
      }
      case "matches": {
        const { kind: _kind, id: _id, seq: answered, ...result } = data;
        return deliverSearch(answered, result);
      }
      case "frame":
        break;
    }
    let frame: HostFrame;
    try {
      frame = decodeHostFrame(data.frame);
    } catch (error) {
      if (!(error instanceof ScreenFrameError)) throw error;
      console.error(error);
      request({ kind: "unsubscribe", id });
      return finish("invalid");
    }
    scheduleReady();
    const bytes = data.frame.byteLength;
    if (frame.kind === "history") {
      if (!frame.page) displayChanged = true;
      handlers.history?.(frame, bytes);
    } else if (frame.kind === "placements" || frame.kind === "image" || frame.kind === "clipboard")
      handlers.extra?.(frame, bytes);
    else {
      const searchChanged = updateSearchScreen(frame);
      displayChanged ||= searchChanged;
      handlers.frame(frame, bytes, data.frame, searchChanged);
    }
    appliedFrames++;
    applyDisplay();
  };
  port.addEventListener("message", listener);
  port.start();
  request({
    kind: "subscribe",
    id,
    ...terminal,
    ...(schedule && { paced: true }),
    ...(handlers.history && { history: true, searchPaging: true }),
    ...(handlers.extra && { extras: true }),
  });
  const stop = () => {
    if (!open) return;
    open = false;
    port.removeEventListener("message", listener);
    settleQueries();
    request({ kind: "unsubscribe", id });
  };
  /** 发一次只读查询，按类型收结果；已退订时兑现 null。 */
  const ask = <T>(
    build: (seq: number) => TerminalHostRequest,
    register: (seq: number, resolve: (result: T | null) => void) => void,
  ): Promise<T | null> => {
    if (!open) return Promise.resolve(null);
    const current = query;
    query = (query + 1) >>> 0;
    return new Promise<T | null>((resolve) => {
      register(current, resolve);
      request(build(current));
    });
  };
  const control = (message: TerminalHostRequest) => {
    if (open) request(message);
  };
  /** 取下一个输入序号发出请求；已退订时不上端口，异步报没发出（调用方先拿到序号再收到结果）。 */
  const sequenced = (build: (seq: number) => TerminalHostRequest) => {
    const current = seq;
    seq = (seq + 1) >>> 0;
    if (open) request(build(current));
    else queueMicrotask(() => handlers.unsent?.(current));
    return current;
  };
  return Object.assign(stop, {
    pause() {
      if (!open || paused) return;
      paused = true;
      for (const [seq, result] of waitingForDisplay) deliverSearch(seq, result);
      control({ kind: "pause", id });
    },
    resume() {
      if (!open || !paused) return;
      paused = false;
      const next = resumeId === TERMINAL_RESUME_ID_MAX ? null : ++resumeId;
      displayResumeId = next;
      displayWaiting = undefined;
      displayChanged = true;
      handlers.modeSnapshotExpected?.(next);
      control({ kind: "resume", id, ...(next !== null && { resumeId: next }) });
    },
    requestHistory: (first: number, count: number) =>
      control({ kind: "history", id, first, count }),
    take: (
      { cols, rows }: { readonly cols: number; readonly rows: number },
      screen?: ScreenControlVersion,
    ) => {
      if (!open) return undefined;
      if (takeId === undefined) {
        takeId = nextTakeId;
        nextTakeId = (nextTakeId + 1) >>> 0;
      }
      if (screen) requestId++;
      const request = { kind: "take", id, cols, rows, takeId } as const;
      port.postMessage(screen ? { ...request, screen, requestId } : request);
      return screen ? requestId : undefined;
    },
    input: (bytes: Uint8Array) =>
      sequenced((current) => ({ kind: "input", id, seq: current, data: copyInput(bytes) })),
    guardedPaste(bytes: Uint8Array, bracketed: boolean) {
      const currentTakeId = takeId;
      if (!open || !guardedPasteReady || currentTakeId === undefined) return;
      return sequenced((seq) => ({
        kind: "guarded-paste",
        id,
        seq,
        takeId: currentTakeId,
        bracketed,
        data: copyInput(bytes),
      }));
    },
    legacyEditingSupported: () => open && legacyEditReady,
    isDirect: () => open && direct,
    attachmentProof: () => (open ? attachmentProof : undefined),
    key(event: TerminalKeyEvent) {
      if (!legacyEditReady && event.legacyEdit !== undefined) {
        const { legacyEdit: _legacyEdit, ...raw } = event;
        return sequenced((seq) => ({ kind: "key", id, seq, event: raw }));
      }
      return sequenced((seq) => ({ kind: "key", id, seq, event }));
    },
    mouse: (event: TerminalMouseEvent) =>
      sequenced((current) => ({ kind: "mouse", id, seq: current, event })),
    resize: ({ cols, rows }: { readonly cols: number; readonly rows: number }) =>
      control({ kind: "resize", id, cols, rows }),
    focus: (focused: boolean) => control({ kind: "focus", id, focused }),
    release: () => {
      takeId = undefined;
      control({ kind: "release", id });
    },
    select: (event: TerminalSelectEvent) =>
      ask<TerminalSelectResult>(
        (current) => ({ kind: "select", id, seq: current, event }),
        (current, resolve) => selections.set(current, resolve),
      ),
    searchAvailable: () => open && searchReady,
    search(text: string, options?: TerminalSearchOptions, signal?: AbortSignal) {
      if (!open || signal?.aborted || text.length > MAX_TERMINAL_SEARCH_QUERY)
        return Promise.resolve(null);
      if (!searchReady)
        return Promise.resolve({ status: "unavailable" as const, total: 0, matches: [] });
      const page = searchPaging && text ? (options?.page ?? { index: 0 }) : undefined;
      if (options?.page && !page)
        return Promise.resolve({ status: "unavailable" as const, total: 0, matches: [] });
      const current = query;
      query = (query + 1) >>> 0;
      return new Promise<TerminalSearchResult | null>((resolve) => {
        const abort = () => finishSearch(null);
        const timer = setTimeout(abort, 5_000);
        const finishSearch = (result: TerminalSearchResult | null) => {
          clearTimeout(timer);
          signal?.removeEventListener("abort", abort);
          matches.delete(current);
          waitingForDisplay.delete(current);
          const continuation = page?.snapshot !== undefined;
          if (
            result &&
            !result.status &&
            ((continuation && result.snapshot !== page.snapshot) ||
              (result.snapshot !== undefined &&
                (!page ||
                  !result.range ||
                  result.range.start > page.index ||
                  (result.total > 0 && page.index >= result.range.end))) ||
              (!result.snapshot && (result.range?.start ?? 0) !== 0))
          ) {
            resolve(null);
            return;
          }
          resolve(result);
        };
        signal?.addEventListener("abort", abort, { once: true });
        matches.set(current, finishSearch);
        try {
          request({
            kind: "search",
            id,
            seq: current,
            query: text,
            ...(options?.caseSensitive !== undefined && { caseSensitive: options.caseSensitive }),
            ...(page && { page }),
          });
        } catch {
          finishSearch(null);
        }
      });
    },
    cell: (width: number, height: number) => {
      const [w, h] = [Math.round(width), Math.round(height)];
      if (w >= 1 && h >= 1 && w <= 1024 && h <= 1024)
        control({ kind: "cell", id, width: w, height: h });
    },
  });
}

// 远程 Host 通道（SIGO-189）：远端（Worker）解下行记录、拼上行请求用。
export {
  encodeRemoteRecord,
  MAX_REMOTE_INPUT_CHUNK,
  MAX_REMOTE_RECORD,
  MAX_REMOTE_REQUESTS,
  MAX_SCREEN_PENDING_INPUT,
  RemoteRecordError,
  RemoteRecordReader,
  remoteHostRequestSchema,
  type RemoteHostRequest,
  type RemoteScreenUpdate,
  SCREEN_PROTOCOL_VERSION,
  screenGreetingSchema,
} from "./remote.ts";
export type { ScreenControlVersion, ScreenTakeResult } from "./contract.ts";
