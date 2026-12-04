// 解析 worker：一个 wasm 实例挂若干终端，喂字节、读屏写进各自的 SAB、转发事件（ADR-0028）。
// 平台无关：浏览器 Worker 与 Node worker_threads 都经 WorkerScope 接进来。
import { INFO, modeBit } from "./layout.ts";
import { parseToWorker, type FromWorker, type ToWorker } from "./protocol.ts";
import { ScreenWriter } from "./screen.ts";
import {
  createVtRuntime,
  WRITE_SLICE_BYTES,
  type ScreenStamp,
  type VtRuntime,
  type VtTerminal,
} from "./vt.ts";

/** worker 这一侧的收发口。 */
export interface WorkerScope {
  postMessage(message: FromWorker, transfer?: Transferable[]): void;
  onMessage(handler: (message: unknown) => void): void;
}

/** 程序打开同步输出（DEC 2026）后最多这么久不发布新画面，超时照常发布（与 Host 的放行一致）。 */
export const SYNC_OUTPUT_TIMEOUT_MS = 1000;

/**
 * 同一终端两次发布之间至少隔这么久（SIGO-296）。渲染端一帧（120Hz 约 8.3 ms）最多画一次；刷屏时 core 按 PTY 读的
 * 粒度（几 KB）一段段转来，逐段发布会让解析 worker 反复读屏、主线程被反复唤醒（实测 25 MB/s 时每秒约一万帧）。
 * 距上次发布已过间隔时立即发布（回显、安静后的第一段不多等），间隔内到的合并到间隔末尾一起发布。
 */
export const PUBLISH_INTERVAL_MS = 4;

interface Mounted {
  readonly vt: VtTerminal;
  screen: ScreenWriter;
  readonly queue: Uint8Array[];
  queued: number;
  dirty: boolean;
  /** 同步输出开始的时刻；没在同步输出时为 undefined。 */
  heldSince: number | undefined;
  /** 同步输出期间读走过脏行，结束后要整屏发布一次。 */
  needsFull: boolean;
  /** 上次发布的时刻（performance.now）；合并间隔从这里算。 */
  publishedAt: number;
}

/** 屏幕缓冲按网格留余量，窗口小幅变大时不必换 SAB。 */
function capacity(value: number): number {
  return Math.ceil((value * 5) / 4 / 8) * 8;
}

export function startVtWorker(scope: WorkerScope): void {
  let runtime: VtRuntime | undefined;
  let memoryLimit = Number.POSITIVE_INFINITY;
  let stopped = false;
  const early: ToWorker[] = [];
  const terminals = new Map<string, Mounted>();
  const flushes: number[] = [];
  let scheduled = false;
  /** 合并间隔末尾补发布的定时器。 */
  let deferred: ReturnType<typeof setTimeout> | undefined;
  const yielder = new MessageChannel();
  yielder.port1.addEventListener("message", () => {
    scheduled = false;
    pump();
  });
  yielder.port1.start();

  const post = (message: FromWorker, transfer?: Transferable[]) =>
    scope.postMessage(message, transfer);

  function schedule() {
    if (scheduled || stopped) return;
    scheduled = true;
    yielder.port2.postMessage(0);
  }

  function publish(id: string, entry: Mounted, force = false) {
    if (!entry.dirty && !force) return;
    entry.dirty = false;
    const frame = entry.vt.capture(force || entry.needsFull);
    const held = (frame.info[INFO.modes] ?? 0) & modeBit(2026);
    if (held && !force) {
      entry.heldSince ??= Date.now();
      if (Date.now() - entry.heldSince < SYNC_OUTPUT_TIMEOUT_MS) {
        entry.needsFull = true;
        return;
      }
    } else entry.heldSince = undefined;
    if (!entry.screen.fits(frame.cols, frame.rows)) {
      entry.screen = new ScreenWriter(capacity(frame.cols), capacity(frame.rows));
      post({ t: "screen", id, buffer: entry.screen.buffer });
      publish(id, entry, true);
      return;
    }
    if (entry.needsFull && !frame.full) {
      entry.needsFull = false;
      publish(id, entry, true);
      return;
    }
    entry.needsFull = false;
    const events = entry.vt.takeEvents();
    entry.screen.publish(frame, entry.vt.title);
    entry.publishedAt = performance.now();
    for (const event of events) {
      if (event.kind === "bell") post({ t: "bell", id });
      else if (event.kind === "title") post({ t: "title", id, title: event.title });
      else post({ t: "clipboard", id, target: event.target, text: event.text });
    }
  }

  /** 给一个终端喂至多 `budget` 字节的积压。 */
  function feed(entry: Mounted, budget: number) {
    while (budget > 0 && entry.queue.length > 0) {
      const head = entry.queue[0];
      if (!head) break;
      const part = head.byteLength <= budget ? head : head.subarray(0, budget);
      entry.vt.write(part);
      budget -= part.byteLength;
      entry.queued -= part.byteLength;
      if (part === head) entry.queue.shift();
      else entry.queue[0] = head.subarray(part.byteLength);
      entry.dirty = true;
    }
  }

  /**
   * 轮流给每个有积压的终端喂一片（≤64 KB），按合并间隔发布；还有积压就让出线程再来。间隔内没发布的，
   * 到间隔末尾由定时器补上；有 flush 在等且积压已喂完时全部立即发布再回复。
   */
  function pump() {
    if (stopped || !runtime) return;
    let pending = false;
    for (const entry of terminals.values()) {
      feed(entry, WRITE_SLICE_BYTES);
      if (entry.queue.length > 0) pending = true;
    }
    if (runtime.memoryBytes > memoryLimit) {
      stopped = true;
      post({ t: "overflow", memoryBytes: runtime.memoryBytes });
      return;
    }
    const flushing = !pending && flushes.length > 0;
    const now = performance.now();
    let due = Number.POSITIVE_INFINITY;
    for (const [id, entry] of terminals) {
      if (!entry.dirty) continue;
      const wait = entry.publishedAt + PUBLISH_INTERVAL_MS - now;
      if (flushing || wait <= 0) publish(id, entry);
      else due = Math.min(due, wait);
    }
    if (pending) schedule();
    // 补发布的定时器已在等就不重排：刷屏时每段都会进来一次，逐段重设定时器本身就是开销。早到的那次 pump 发现
    // 还没到间隔，会再排一次。
    else if (due !== Number.POSITIVE_INFINITY && deferred === undefined)
      deferred = setTimeout(() => {
        deferred = undefined;
        pump();
      }, due);
    if (flushing) for (const req of flushes.splice(0)) post({ t: "reply", req, value: null });
  }

  function reply(req: number, run: () => unknown) {
    try {
      const value = run();
      const transfer =
        typeof value === "object" &&
        value !== null &&
        "cells" in value &&
        value.cells instanceof Uint32Array
          ? [
              value.cells.buffer,
              ...("extras" in value && value.extras instanceof Uint32Array
                ? [value.extras.buffer]
                : []),
            ]
          : [];
      post({ t: "reply", req, value }, transfer);
    } catch (error) {
      post({ t: "failed", req, reason: error instanceof Error ? error.message : String(error) });
    }
  }

  /** 结果对应的 SAB 帧；同步输出压着发布（读走的脏行还没整屏补发）时 SAB 落后于终端，标为 held。 */
  function stamp(entry: Mounted): ScreenStamp {
    return {
      frame: entry.screen.frame,
      scrollback: entry.screen.scrollback,
      held: entry.needsFull,
    };
  }

  function mounted(id: string): Mounted {
    const entry = terminals.get(id);
    if (!entry) throw new Error(`Terminal ${id} is not mounted.`);
    return entry;
  }

  function handle(message: ToWorker) {
    if (!runtime) {
      early.push(message);
      return;
    }
    switch (message.t) {
      case "init":
        return;
      case "mount": {
        terminals.get(message.id)?.vt.free();
        const vt = runtime.createTerminal(message.cols, message.rows, message.scrollback);
        const screen = new ScreenWriter(capacity(message.cols), capacity(message.rows));
        const entry: Mounted = {
          vt,
          screen,
          queue: [],
          queued: 0,
          dirty: true,
          heldSince: undefined,
          needsFull: false,
          publishedAt: Number.NEGATIVE_INFINITY,
        };
        terminals.set(message.id, entry);
        post({ t: "screen", id: message.id, buffer: screen.buffer });
        publish(message.id, entry, true);
        return;
      }
      case "unmount":
        terminals.get(message.id)?.vt.free();
        terminals.delete(message.id);
        return;
      case "write": {
        const entry = terminals.get(message.id);
        if (!entry || message.bytes.byteLength === 0) return;
        entry.queue.push(message.bytes);
        entry.queued += message.bytes.byteLength;
        schedule();
        return;
      }
      case "resize": {
        const entry = terminals.get(message.id);
        if (!entry) return;
        entry.vt.resize(message.cols, message.rows);
        entry.dirty = true;
        publish(message.id, entry);
        return;
      }
      case "scrollback":
        terminals.get(message.id)?.vt.setScrollback(message.lines);
        return;
      case "history":
        return reply(message.req, () => {
          const entry = mounted(message.id);
          // 先喂完之前送达的字节并发布：读历史会吸收终端的脏标记；结果也要和 SAB 的同一帧对得上。
          feed(entry, entry.queued);
          publish(message.id, entry);
          return { ...entry.vt.history(message.start, message.count), ...stamp(entry) };
        });
      case "search":
        return reply(message.req, () => {
          const entry = mounted(message.id);
          // 匹配覆盖之前送达的全部字节；坐标按此刻的终端算，先发布，调用方才能套到同一帧的画面上（SIGO-287）。
          feed(entry, entry.queued);
          publish(message.id, entry);
          return {
            ...entry.vt.search(message.needle, {
              caseSensitive: message.caseSensitive,
              limit: message.limit,
            }),
            ...stamp(entry),
          };
        });
      case "flush":
        flushes.push(message.req);
        schedule();
        return;
      case "stats":
        return reply(message.req, () => ({
          memoryBytes: runtime?.memoryBytes ?? 0,
          terminals: terminals.size,
        }));
    }
  }

  scope.onMessage((raw) => {
    if (stopped) return;
    const message = parseToWorker(raw);
    if (!message) {
      post({ t: "crash", reason: "Received an unrecognized message." });
      return;
    }
    if (message.t === "init") {
      memoryLimit = message.memoryLimitBytes;
      createVtRuntime(message.module).then(
        (created) => {
          runtime = created;
          post({ t: "ready" });
          for (const queued of early.splice(0)) handle(queued);
        },
        (error: unknown) =>
          post({ t: "crash", reason: error instanceof Error ? error.message : String(error) }),
      );
      return;
    }
    handle(message);
  });
}
