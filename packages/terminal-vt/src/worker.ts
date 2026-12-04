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
/** 空载或聚焦交互小包阈值：不超过此大小且本终端无积压时直接同步解析发布，省去多余宏任务跳转。 */
const IMMEDIATE_WRITE_BYTES = 4 * 1024;
/**
 * 同一终端持续输出/积压期间两次 SAB 发布之间的最小间隔（约 120Hz 帧周期；SIGO-296 & SIGO-323）。
 * 距上次发布已过间隔（回显、安静后的第一段）或聚焦交互小包立即发布，间隔内到的非聚焦连续输出合并到间隔末尾一起发布。
 */
export const PUBLISH_INTERVAL_MS = 8;
/** 单终端独占积压时单轮 pump 最多连续喂入的 64 KiB 切片数，减少调度开销且避免阻塞消息插队。 */
const PUMP_MAX_SLICES_PER_TURN = 4;
/** 单轮 pump 连续喂入的时间预算（ms），超出即让出事件循环。 */
const PUMP_SLICE_BUDGET_MS = 2;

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
  let priorityId: string | undefined;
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

  function checkMemory(): boolean {
    if (stopped) return true;
    if (!runtime || runtime.memoryBytes <= memoryLimit) return false;
    stopped = true;
    post({ t: "overflow", memoryBytes: runtime.memoryBytes });
    return true;
  }

  function scheduleDeferred(due: number) {
    if (deferred !== undefined || stopped) return;
    deferred = setTimeout(
      () => {
        deferred = undefined;
        pump();
      },
      Math.max(0, due),
    );
  }

  function publish(id: string, entry: Mounted, force = false, stampPublishTime = true) {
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
      publish(id, entry, true, stampPublishTime);
      return;
    }
    if (entry.needsFull && !frame.full) {
      entry.needsFull = false;
      publish(id, entry, true, stampPublishTime);
      return;
    }
    entry.needsFull = false;
    const events = entry.vt.takeEvents();
    entry.screen.publish(frame, entry.vt.title);
    if (stampPublishTime) entry.publishedAt = performance.now();
    for (const event of events) {
      if (event.kind === "bell") post({ t: "bell", id });
      else if (event.kind === "title") post({ t: "title", id, title: event.title });
      else post({ t: "clipboard", id, target: event.target, text: event.text });
    }
  }

  /** 聚焦终端排空时或已过发布间隔时发布；非聚焦连续输出按间隔合并。 */
  function maybePublish(id: string, entry: Mounted, isPriority: boolean) {
    if (!entry.dirty) return;
    if (
      (isPriority && entry.queued === 0) ||
      performance.now() - entry.publishedAt >= PUBLISH_INTERVAL_MS
    )
      publish(id, entry);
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

  /** 优先处理聚焦与小队列终端，再处理持续刷屏终端；连续输出按合并间隔发布，flush 时全部补发。 */
  function pump() {
    if (stopped || !runtime) return;
    const priorityEntries: [string, Mounted][] = [];
    const smallEntries: [string, Mounted][] = [];
    const bulkEntries: [string, Mounted][] = [];

    for (const pair of terminals) {
      const [id, entry] = pair;
      if (entry.queue.length === 0 && !entry.dirty) continue;
      if (id === priorityId) priorityEntries.push(pair);
      else if (entry.queued <= WRITE_SLICE_BYTES) smallEntries.push(pair);
      else bulkEntries.push(pair);
    }

    let pending = false;
    for (const [group, isPriority] of [
      [priorityEntries, true],
      [smallEntries, false],
    ] as const) {
      for (const [id, entry] of group) {
        feed(entry, WRITE_SLICE_BYTES);
        maybePublish(id, entry, isPriority);
        if (entry.queue.length > 0) pending = true;
      }
    }

    const soloBulk =
      priorityEntries.length === 0 && smallEntries.length === 0 && bulkEntries.length === 1;
    const maxSlices = soloBulk ? PUMP_MAX_SLICES_PER_TURN : 1;
    for (const [id, entry] of bulkEntries) {
      const startedAt = performance.now();
      for (let slice = 0; slice < maxSlices && entry.queue.length > 0; slice += 1) {
        feed(entry, WRITE_SLICE_BYTES);
        if (slice + 1 < maxSlices && performance.now() - startedAt >= PUMP_SLICE_BUDGET_MS) break;
      }
      maybePublish(id, entry, false);
      if (entry.queue.length > 0) pending = true;
    }

    if (checkMemory()) return;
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
    else if (due !== Number.POSITIVE_INFINITY) scheduleDeferred(due);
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
    if (stopped) return;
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
        publish(message.id, entry, true, false);
        return;
      }
      case "unmount":
        if (priorityId === message.id) priorityId = undefined;
        terminals.get(message.id)?.vt.free();
        terminals.delete(message.id);
        return;
      case "priority":
        priorityId = message.id ?? undefined;
        return;
      case "write": {
        const entry = terminals.get(message.id);
        if (!entry || message.bytes.byteLength === 0) return;
        // 空载或聚焦终端的小包回显直接同步解析并发布进 SAB，省去多余宏任务跳转与刷屏排队；
        // 非聚焦终端在发布间隔内连续到的小包仍按 PUBLISH_INTERVAL_MS 合并发布。
        if (
          entry.queue.length === 0 &&
          message.bytes.byteLength <= IMMEDIATE_WRITE_BYTES &&
          (!scheduled || message.id === priorityId)
        ) {
          entry.vt.write(message.bytes);
          entry.dirty = true;
          const wait = entry.publishedAt + PUBLISH_INTERVAL_MS - performance.now();
          if (message.id === priorityId || wait <= 0) publish(message.id, entry);
          else scheduleDeferred(wait);
          checkMemory();
          return;
        }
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
          for (const queued of early.splice(0)) {
            if (stopped) break;
            handle(queued);
          }
        },
        (error: unknown) =>
          post({ t: "crash", reason: error instanceof Error ? error.message : String(error) }),
      );
      return;
    }
    handle(message);
  });
}
