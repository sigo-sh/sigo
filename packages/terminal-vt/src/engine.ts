// 本地终端引擎（ADR-0028）：主线程侧的解析 worker 池。对外只有挂载 / 卸载、喂字节、按终端拿屏幕 SAB、
// 读历史、搜索和事件。React-free，平台差异（怎么起 worker）由调用方经 `spawn` 传入。
import {
  parseFromWorker,
  parseHistory,
  parseSearchResult,
  parseStats,
  type FromWorker,
  type ToWorker,
  type WorkerStats,
} from "./protocol.ts";
import {
  BACKGROUND_SCROLLBACK_LINES,
  RECENT_SCROLLBACK_LINES,
  type StampedHistory,
  type StampedSearch,
} from "./vt.ts";

/** 主线程这一侧的 worker 口：浏览器 Worker 和 Node worker_threads 各自适配。 */
export interface WorkerPort {
  postMessage(message: ToWorker, transfer?: Transferable[]): void;
  listen(handler: (message: unknown) => void): void;
  terminate(): void;
}

/** 历史档位：可见与最近访问的终端留 10000 行，后台终端留 2000 行。 */
export type HistoryTier = "recent" | "background";

export type EngineEvent =
  /** 这个终端的屏幕换了一块 SAB（挂载、网格超出容量、重建之后）。旧的不再更新。 */
  | { readonly kind: "screen"; readonly id: string; readonly buffer: SharedArrayBuffer }
  | { readonly kind: "title"; readonly id: string; readonly title: string }
  | { readonly kind: "bell"; readonly id: string }
  | {
      readonly kind: "clipboard";
      readonly id: string;
      readonly target: "standard" | "selection" | "primary";
      readonly text: string;
    }
  /**
   * worker 超过内存上限或崩溃后已重建：这些终端已按原尺寸重新挂上（空白），调用方要重新挂流
   * （从 core 重新取一屏完整画面再续上字节）。重建前未完成的历史、搜索请求以失败结束。
   */
  | {
      readonly kind: "remount";
      readonly ids: readonly string[];
      readonly reason: "memory" | "crash";
    };

export interface EngineOptions {
  /** 已编译的 wasm 版 libghostty-vt（`@sigo/terminal-vt/ghostty-vt.wasm`）。 */
  readonly module: WebAssembly.Module;
  /** 起一个解析 worker（脚本入口调用 `startVtWorker`）。 */
  readonly spawn: () => WorkerPort;
  /** worker 数，2–4；默认按 CPU 核数的一半。 */
  readonly workers?: number;
  /** 每个 worker 的 wasm 内存上限（字节），超过即重建。默认 512 MiB。 */
  readonly memoryLimitBytes?: number;
  readonly onEvent?: (event: EngineEvent) => void;
}

export interface MountOptions {
  readonly cols: number;
  readonly rows: number;
  readonly history?: HistoryTier;
}

export interface WriteOptions {
  /** 调用方不再复用这段字节时可转移其独占 ArrayBuffer，省去跨 worker 结构化克隆拷贝。 */
  readonly transfer?: boolean;
}

function send(port: WorkerPort, message: ToWorker) {
  port.postMessage(message);
}

export const DEFAULT_MEMORY_LIMIT_BYTES: number = 512 * 1024 * 1024;

interface Pending {
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: Error) => void;
}

interface Slot {
  port: WorkerPort;
  readonly ids: Set<string>;
  readonly pending: Map<number, Pending>;
}

interface TerminalState {
  slot: Slot;
  cols: number;
  rows: number;
  history: HistoryTier;
  buffer: SharedArrayBuffer | undefined;
}

function scrollbackOf(tier: HistoryTier): number {
  return tier === "recent" ? RECENT_SCROLLBACK_LINES : BACKGROUND_SCROLLBACK_LINES;
}

/** 重建前未完成的请求。 */
export class EngineRebuilt extends Error {
  constructor() {
    super("Parser worker was recreated before the request finished.");
    this.name = "EngineRebuilt";
  }
}

export class TerminalEngine {
  readonly #options: EngineOptions;
  readonly #memoryLimit: number;
  readonly #slots: Slot[] = [];
  readonly #terminals = new Map<string, TerminalState>();
  /**
   * 本轮还没交给 worker 的字节，按终端攒（SIGO-296）：数据通道一条消息里常有同一终端的十几段输出，逐段 postMessage
   * 让解析 worker 每秒处理上万条消息。本轮结束（微任务）时每个终端合成一条；其他操作先把攒着的发出去，先后不变。
   */
  readonly #writes = new Map<string, { bytes: Uint8Array; transfer: boolean }[]>();
  #writesQueued = false;
  #priorityId: string | undefined;
  #prioritySlot: Slot | undefined;
  #nextRequest = 1;
  #disposed = false;

  constructor(options: EngineOptions) {
    this.#options = options;
    this.#memoryLimit = options.memoryLimitBytes ?? DEFAULT_MEMORY_LIMIT_BYTES;
    const cores = typeof navigator === "object" ? navigator.hardwareConcurrency : 4;
    const count = Math.max(2, Math.min(4, Math.floor(options.workers ?? cores / 2)));
    for (let index = 0; index < count; index += 1) {
      const slot: Slot = { port: this.#spawn(() => slot), ids: new Set(), pending: new Map() };
      this.#slots.push(slot);
    }
  }

  get workers(): number {
    return this.#slots.length;
  }

  #spawn(slot: () => Slot): WorkerPort {
    const port = this.#options.spawn();
    port.listen((raw) => {
      const current = slot();
      if (current.port !== port) return; // 已被替换的旧 worker
      const message = parseFromWorker(raw);
      if (message) this.#receive(current, message);
    });
    send(port, {
      t: "init",
      module: this.#options.module,
      memoryLimitBytes: this.#memoryLimit,
    });
    return port;
  }

  #emit(event: EngineEvent) {
    this.#options.onEvent?.(event);
  }

  #receive(slot: Slot, message: FromWorker) {
    switch (message.t) {
      case "ready":
        return;
      case "screen": {
        const state = this.#terminals.get(message.id);
        if (!state || state.slot !== slot) return;
        state.buffer = message.buffer;
        this.#emit({ kind: "screen", id: message.id, buffer: message.buffer });
        return;
      }
      case "title":
      case "bell":
      case "clipboard": {
        if (this.#terminals.get(message.id)?.slot !== slot) return;
        if (message.t === "title")
          this.#emit({ kind: "title", id: message.id, title: message.title });
        else if (message.t === "bell") this.#emit({ kind: "bell", id: message.id });
        else
          this.#emit({
            kind: "clipboard",
            id: message.id,
            target: message.target,
            text: message.text,
          });
        return;
      }
      case "reply": {
        const pending = slot.pending.get(message.req);
        slot.pending.delete(message.req);
        pending?.resolve(message.value);
        return;
      }
      case "failed": {
        const pending = slot.pending.get(message.req);
        slot.pending.delete(message.req);
        pending?.reject(new Error(message.reason));
        return;
      }
      case "overflow":
        return this.#rebuild(slot, "memory");
      case "crash":
        return this.#rebuild(slot, "crash");
    }
  }

  /** 换掉这个 worker：旧的终止，新的按原尺寸重新挂上同样的终端，再请调用方重新挂流。 */
  #rebuild(slot: Slot, reason: "memory" | "crash") {
    if (this.#disposed) return;
    slot.port.terminate();
    for (const pending of slot.pending.values()) pending.reject(new EngineRebuilt());
    slot.pending.clear();
    slot.port = this.#spawn(() => slot);
    const ids = [...slot.ids];
    for (const id of ids) {
      const state = this.#terminals.get(id);
      if (!state) continue;
      state.buffer = undefined;
      send(slot.port, {
        t: "mount",
        id,
        cols: state.cols,
        rows: state.rows,
        scrollback: scrollbackOf(state.history),
      });
    }
    if (this.#prioritySlot === slot && this.#priorityId !== undefined)
      send(slot.port, { t: "priority", id: this.#priorityId });
    if (ids.length > 0) this.#emit({ kind: "remount", ids, reason });
  }

  /** 把攒着的字节交给各自的 worker（每个终端一条，按到达顺序拼接；独占缓冲可零拷贝转移）。 */
  #drainWrites(): void {
    this.#writesQueued = false;
    for (const [id, parts] of this.#writes) {
      const state = this.#terminals.get(id);
      if (!state) continue;
      if (parts.length === 1) {
        const first = parts[0];
        if (!first) continue;
        const { bytes, transfer } = first;
        if (
          transfer &&
          bytes.buffer instanceof ArrayBuffer &&
          bytes.byteOffset === 0 &&
          bytes.byteLength === bytes.buffer.byteLength
        ) {
          state.slot.port.postMessage({ t: "write", id, bytes }, [bytes.buffer]);
        } else {
          send(state.slot.port, { t: "write", id, bytes });
        }
        continue;
      }
      if (parts.length > 1) {
        const bytes = new Uint8Array(
          parts.reduce((total, part) => total + part.bytes.byteLength, 0),
        );
        let offset = 0;
        for (const part of parts) {
          bytes.set(part.bytes, offset);
          offset += part.bytes.byteLength;
        }
        state.slot.port.postMessage({ t: "write", id, bytes }, [bytes.buffer]);
      }
    }
    this.#writes.clear();
  }

  #state(id: string): TerminalState {
    const state = this.#terminals.get(id);
    if (!state) throw new Error(`Terminal ${id} is not mounted.`);
    return state;
  }

  #request<T>(
    slot: Slot,
    message: (req: number) => ToWorker,
    parse: (value: unknown) => T,
  ): Promise<T> {
    this.#drainWrites();
    const req = this.#nextRequest;
    this.#nextRequest += 1;
    return new Promise((resolve, reject) => {
      slot.pending.set(req, {
        resolve: (value) => {
          try {
            resolve(parse(value));
          } catch (error) {
            reject(error instanceof Error ? error : new Error(String(error)));
          }
        },
        reject,
      });
      send(slot.port, message(req));
    });
  }

  /** 挂上一个终端（已挂载则按新尺寸重来）。屏幕 SAB 经 `screen` 事件给出，也可用 `screen(id)` 取。 */
  mount(id: string, { cols, rows, history = "recent" }: MountOptions): void {
    if (this.#disposed) throw new Error("Terminal engine has been disposed.");
    this.#drainWrites();
    const existing = this.#terminals.get(id);
    const slot =
      existing?.slot ??
      this.#slots.reduce((best, candidate) =>
        candidate.ids.size < best.ids.size ? candidate : best,
      );
    slot.ids.add(id);
    this.#terminals.set(id, { slot, cols, rows, history, buffer: undefined });
    send(slot.port, { t: "mount", id, cols, rows, scrollback: scrollbackOf(history) });
  }

  unmount(id: string): void {
    const state = this.#terminals.get(id);
    if (!state) return;
    this.#drainWrites();
    if (this.#priorityId === id) {
      this.#priorityId = undefined;
      this.#prioritySlot = undefined;
    }
    this.#terminals.delete(id);
    state.slot.ids.delete(id);
    send(state.slot.port, { t: "unmount", id });
  }

  /** 标记当前聚焦/交互终端，让所在解析 worker 优先于同 worker 内的刷屏终端调度它（SIGO-323）。 */
  setPriority(id: string | undefined): void {
    if (this.#disposed) return;
    const nextState = id !== undefined ? this.#terminals.get(id) : undefined;
    const nextId = nextState ? id : undefined;
    const nextSlot = nextState?.slot;
    if (this.#priorityId === nextId && this.#prioritySlot === nextSlot) return;
    if (this.#prioritySlot && this.#prioritySlot !== nextSlot)
      send(this.#prioritySlot.port, { t: "priority", id: null });
    this.#priorityId = nextId;
    this.#prioritySlot = nextSlot;
    if (nextSlot) send(nextSlot.port, { t: "priority", id: nextId ?? null });
  }

  /**
   * 喂入 core 给的终端字节（传 `transfer: true` 且为独占 ArrayBuffer 时零拷贝转移）。
   * 本轮内同一终端的多段合成一条交给 worker；worker 按 ≤64 KB 切片、各终端轮流处理。
   */
  write(id: string, bytes: Uint8Array, options?: WriteOptions): void {
    if (!this.#terminals.has(id) || bytes.byteLength === 0) return;
    const entry = { bytes, transfer: options?.transfer === true };
    const parts = this.#writes.get(id);
    if (parts) parts.push(entry);
    else this.#writes.set(id, [entry]);
    if (this.#writesQueued) return;
    this.#writesQueued = true;
    queueMicrotask(() => {
      if (this.#writesQueued) this.#drainWrites();
    });
  }

  resize(id: string, cols: number, rows: number): void {
    this.#drainWrites();
    const state = this.#state(id);
    state.cols = cols;
    state.rows = rows;
    send(state.slot.port, { t: "resize", id, cols, rows });
  }

  setHistory(id: string, tier: HistoryTier): void {
    this.#drainWrites();
    const state = this.#state(id);
    if (state.history === tier) return;
    state.history = tier;
    send(state.slot.port, { t: "scrollback", id, lines: scrollbackOf(tier) });
  }

  /** 当前的屏幕 SAB（读法见 `ScreenReader`）；还没到或正在重建时为 undefined。 */
  screen(id: string): SharedArrayBuffer | undefined {
    return this.#terminals.get(id)?.buffer;
  }

  /** 历史第 `start` 行起（0 最旧）的 `count` 行，打包格式同屏幕；带读取时 SAB 的帧号与历史行数。 */
  history(id: string, start: number, count: number): Promise<StampedHistory> {
    return this.#request(
      this.#state(id).slot,
      (req) => ({ t: "history", id, req, start, count }),
      parseHistory,
    );
  }

  search(
    id: string,
    needle: string,
    { caseSensitive = false, limit = 1000 }: { caseSensitive?: boolean; limit?: number } = {},
  ): Promise<StampedSearch> {
    return this.#request(
      this.#state(id).slot,
      (req) => ({ t: "search", id, req, needle, caseSensitive, limit }),
      parseSearchResult,
    );
  }

  /** 等所有 worker 处理完已送达的字节并发布到 SAB。 */
  async flush(): Promise<void> {
    await Promise.all(
      this.#slots.map((slot) =>
        this.#request(
          slot,
          (req) => ({ t: "flush", req }),
          () => undefined,
        ),
      ),
    );
  }

  /** 各 worker 的 wasm 内存与终端数。 */
  stats(): Promise<WorkerStats[]> {
    return Promise.all(
      this.#slots.map((slot) => this.#request(slot, (req) => ({ t: "stats", req }), parseStats)),
    );
  }

  dispose(): void {
    this.#disposed = true;
    this.#writes.clear();
    for (const slot of this.#slots) {
      slot.port.terminate();
      for (const pending of slot.pending.values()) pending.reject(new EngineRebuilt());
      slot.pending.clear();
    }
    this.#terminals.clear();
  }
}

/** 建一个本地终端引擎：起 2–4 个解析 worker，各自加载同一份 wasm。 */
export function createTerminalEngine(options: EngineOptions): TerminalEngine {
  return new TerminalEngine(options);
}
