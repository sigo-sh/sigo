import {
  encodeTerminalRecord,
  encodeTerminalRecords,
  MAX_TERMINAL_OUTPUT_CHUNK_BYTES,
  type DownstreamRecord,
} from "@sigo/terminals/contract";

// 终端数据通道的下行输出调度器（SIGO-323）：
// 1. 短窗口微批合包：空载首包与交互输入后的回显 0 ms 立即同步发出；连续突发小块按 ≤1 ms 或凑满 64 KiB
//    合并为单条同挂载 output 记录，多条记录按上限经 encodeTerminalRecords 一次送往传输层。
// 2. 聚焦/小包优先出队：最近收到 input / image / 可见 take 的聚焦挂载与低流量小包挂载优先于持续刷屏挂载，
//    多挂载竞争时对非聚焦刷屏流采用更紧凑的水位，且聚焦小包可绕过普通刷屏水位直发，避免被 drained() 饿死。
// 3. 严格保序：同一 mountId 字节顺序绝对不变；发 size 或自然结束 unmounted 前可按挂载同步 flush；
//    客户端 unmount 丢弃未发缓冲；通道结束取消定时器并清空缓冲。

/** 微批合包最长等待毫秒。 */
const DEFAULT_BATCH_WINDOW_MS = 1;
/** 距上次该挂载发包超过此时间视为重新进入空载态，首包 0 ms 立即直发。 */
const DEFAULT_BURST_IDLE_MS = 4;
/** 单次传输合包最大原始输出字节数（4 × 64 KiB），降低 MessagePort / WebSocket 帧频次。 */
const DEFAULT_MAX_BATCH_BYTES = 256 * 1024;
/** 单挂载待发队列背压上限，避免无限提前预读 core 流。 */
const DEFAULT_MOUNT_QUEUE_LIMIT_BYTES = 128 * 1024;
/** 判定为「小包交互回显」的字节阈值：允许在刷屏背压期插队直发。 */
const INTERACTIVE_BYTES = 4 * 1024;
/** 多挂载竞争下非聚焦刷屏流的发包节拍（ms）：保持 60fps 流畅刷新（~16 MiB/s），避免打满单线程事件循环阻塞聚焦输入与回显。 */
const BULK_COMPETING_PACE_MS = 4;
/** 聚焦挂载刚收到输入后为回显让路的最长窗口（ms）：回显到达即刻提前结束让路。 */
const INTERACTIVE_YIELD_MS = 16;
/** 聚焦挂载在此窗口内刚发过满块（64 KiB）输出时视为正在自刷屏，不对同通道其他挂载施加竞争节拍。 */
const FOCUSED_BULK_WINDOW_MS = 50;

export interface OutputSchedulerOptions {
  /** 发出编码后的字节，返回传输层此刻待写字节数。 */
  send(bytes: Uint8Array): number;
  /** 待写字节排空（或连接已断）时 resolve。 */
  drained(): Promise<void>;
  /** 单路或聚焦流的传输高水位。 */
  highWaterBytes: number;
  /** 多挂载竞争时普通刷屏流的紧凑水位，防止塞满传输队列阻塞聚焦回显。 */
  bulkHighWaterBytes: number;
  maxChunkBytes?: number;
  maxBatchBytes?: number;
  batchWindowMs?: number;
  burstIdleMs?: number;
  mountQueueLimitBytes?: number;
}

interface Waiter {
  readonly resolve: () => void;
  readonly cleanup: () => void;
}

interface MountQueue {
  readonly mountId: number;
  readonly chunks: Uint8Array[];
  offset: number;
  bytes: number;
  /** 上次为该挂载发出输出的时间戳（ms，用 Date.now 以兼容 fake timers）。 */
  lastFlushAt: number;
  /** 刚收到用户交互（input / image / 可见 take）：下一次小包输出强制 0 ms 直发。 */
  interactivePending: boolean;
  /** 显式要求立即发（如经中继的 budget 流控模式）。 */
  immediate: boolean;
  readonly waiters: Waiter[];
}

export class TerminalOutputScheduler {
  readonly #options: OutputSchedulerOptions;
  readonly #maxChunkBytes: number;
  readonly #maxBatchBytes: number;
  readonly #batchWindowMs: number;
  readonly #burstIdleMs: number;
  readonly #mountQueueLimitBytes: number;
  readonly #queues = new Map<number, MountQueue>();
  /** 已登记的挂载及其对应的底层终端键（同一终端在后台 Space 重复挂载时不互相节流）。 */
  readonly #knownMounts = new Map<number, string>();
  #focusedMountId: number | undefined;
  #focusedLastBulkAt = Number.NEGATIVE_INFINITY;
  #pendingBytes = 0;
  #draining = false;
  #disposed = false;
  #batchTimer: ReturnType<typeof setTimeout> | undefined;
  #batchTimerAt = Number.POSITIVE_INFINITY;
  #bulkResumeAt = 0;
  #interactiveYieldUntil = 0;
  #roundRobinCursor = 0;

  constructor(options: OutputSchedulerOptions) {
    this.#options = options;
    this.#maxChunkBytes = options.maxChunkBytes ?? MAX_TERMINAL_OUTPUT_CHUNK_BYTES;
    this.#maxBatchBytes = options.maxBatchBytes ?? DEFAULT_MAX_BATCH_BYTES;
    this.#batchWindowMs = options.batchWindowMs ?? DEFAULT_BATCH_WINDOW_MS;
    this.#burstIdleMs = options.burstIdleMs ?? DEFAULT_BURST_IDLE_MS;
    this.#mountQueueLimitBytes = options.mountQueueLimitBytes ?? DEFAULT_MOUNT_QUEUE_LIMIT_BYTES;
  }

  /** 登记挂载，便于判断通道是否存在多挂载竞争以及是否指向同一底层终端。 */
  registerMount(mountId: number, terminalKey: string = String(mountId)): void {
    this.#knownMounts.set(mountId, terminalKey);
  }

  /** 收到 input / image / 可见 take：标记聚焦挂载，并让其下一次小包回显 0 ms 直发。 */
  markInteractive(mountId: number, yieldBulk: boolean = true): void {
    this.#focusedMountId = mountId;
    if (yieldBulk) this.#interactiveYieldUntil = Date.now() + INTERACTIVE_YIELD_MS;
    const queue = this.#queues.get(mountId);
    if (queue) {
      queue.interactivePending = true;
      if (queue.bytes > 0) this.#pump(false);
    }
  }

  /** 挂载变为不可见时若正好是当前焦点，释放焦点标记。 */
  clearFocus(mountId: number): void {
    if (this.#focusedMountId === mountId) this.#focusedMountId = undefined;
  }

  /** 同步控制记录发出后的传输待写字节数。 */
  notePending(pending: number): void {
    this.#pendingBytes = pending;
  }

  /**
   * 投递一段终端输出字节；当本挂载积压超过队列上限时返回 Promise 施加背压，避免无限预读 core。
   * 同一挂载内严格保持字节顺序。
   */
  push(
    mountId: number,
    data: Uint8Array,
    signal: AbortSignal,
    options?: { immediate?: boolean },
  ): Promise<void> | undefined {
    if (this.#disposed || signal.aborted || data.byteLength === 0) return undefined;
    const queue = this.#queueOf(mountId);
    queue.chunks.push(data);
    queue.bytes += data.byteLength;
    if (options?.immediate) queue.immediate = true;
    this.#pump(false);
    if (this.#disposed || signal.aborted || queue.bytes < this.#mountQueueLimitBytes)
      return undefined;
    return this.#waitQueueSpace(queue, signal);
  }

  /** 发 size 或自然结束 unmounted 之前，把该挂载缓冲里的输出立刻按序刷出。 */
  flushMount(mountId: number): void {
    if (this.#disposed) return;
    const queue = this.#queues.get(mountId);
    if (!queue || queue.bytes === 0) return;
    const now = Date.now();
    while (!this.#disposed && queue.bytes > 0) {
      const records: DownstreamRecord[] = [];
      let batchBytes = 0;
      while (queue.bytes > 0 && batchBytes < this.#maxBatchBytes) {
        const chunk = takeChunk(queue, this.#maxChunkBytes);
        records.push({ kind: "output", mountId, data: chunk });
        batchBytes += chunk.byteLength;
      }
      this.#transmit(records);
      queue.lastFlushAt = now;
    }
    queue.interactivePending = false;
    queue.immediate = false;
    this.#releaseWaiters(queue);
    if (!this.#hasBuffered()) this.#clearTimer();
  }

  /** 客户端主动 unmount：丢弃该挂载尚未发出的缓冲并清理焦点。 */
  dropMount(mountId: number): void {
    this.#knownMounts.delete(mountId);
    this.clearFocus(mountId);
    const queue = this.#queues.get(mountId);
    if (!queue) return;
    queue.chunks.length = 0;
    queue.offset = 0;
    queue.bytes = 0;
    this.#releaseWaiters(queue);
    this.#queues.delete(mountId);
    if (!this.#hasBuffered()) this.#clearTimer();
  }

  /** 通道结束或断开：取消微批定时器，清空全部缓冲并唤醒等待者。 */
  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#clearTimer();
    for (const queue of this.#queues.values()) {
      queue.chunks.length = 0;
      queue.offset = 0;
      queue.bytes = 0;
      this.#releaseWaiters(queue);
    }
    this.#queues.clear();
    this.#knownMounts.clear();
    this.#focusedMountId = undefined;
  }

  #queueOf(mountId: number): MountQueue {
    let queue = this.#queues.get(mountId);
    if (!queue) {
      queue = {
        mountId,
        chunks: [],
        offset: 0,
        bytes: 0,
        lastFlushAt: Number.NEGATIVE_INFINITY,
        interactivePending: mountId === this.#focusedMountId,
        immediate: false,
        waiters: [],
      };
      this.#queues.set(mountId, queue);
    }
    return queue;
  }

  #waitQueueSpace(queue: MountQueue, signal: AbortSignal): Promise<void> {
    return new Promise<void>((resolve) => {
      const done = () => {
        const index = queue.waiters.indexOf(waiter);
        if (index >= 0) queue.waiters.splice(index, 1);
        waiter.cleanup();
        resolve();
      };
      const waiter: Waiter = {
        resolve: done,
        cleanup: () => signal.removeEventListener("abort", done),
      };
      signal.addEventListener("abort", done, { once: true });
      queue.waiters.push(waiter);
    });
  }

  #releaseWaiters(queue: MountQueue): void {
    if (queue.waiters.length === 0) return;
    if (!this.#disposed && queue.bytes >= this.#mountQueueLimitBytes) return;
    for (const waiter of queue.waiters.splice(0)) {
      waiter.cleanup();
      waiter.resolve();
    }
  }

  #hasBuffered(): boolean {
    for (const queue of this.#queues.values()) if (queue.bytes > 0) return true;
    return false;
  }

  #clearTimer(): void {
    if (this.#batchTimer === undefined) return;
    clearTimeout(this.#batchTimer);
    this.#batchTimer = undefined;
    this.#batchTimerAt = Number.POSITIVE_INFINITY;
  }

  #armTimer(delayMs: number = this.#batchWindowMs): void {
    if (this.#disposed) return;
    const wait = Math.max(1, Math.ceil(delayMs));
    const targetAt = Date.now() + wait;
    if (this.#batchTimer !== undefined && this.#batchTimerAt <= targetAt) return;
    this.#clearTimer();
    this.#batchTimerAt = targetAt;
    this.#batchTimer = setTimeout(() => {
      this.#batchTimer = undefined;
      this.#batchTimerAt = Number.POSITIVE_INFINITY;
      if (!this.#disposed) this.#pump(true);
    }, wait);
  }

  #waitDrain(): void {
    if (this.#draining || this.#disposed) return;
    this.#draining = true;
    void this.#options.drained().then(() => {
      this.#draining = false;
      this.#pendingBytes = 0;
      if (!this.#disposed) this.#pump(true);
    });
  }

  #isPriorityMount(queue: MountQueue, now: number, hasBulkBacklog: boolean): boolean {
    if (queue.mountId === this.#focusedMountId || queue.interactivePending) return true;
    return (
      hasBulkBacklog &&
      queue.bytes <= INTERACTIVE_BYTES &&
      now - queue.lastFlushAt >= this.#burstIdleMs
    );
  }

  #isReadyToSend(
    queue: MountQueue,
    now: number,
    timerFired: boolean,
    isPriority: boolean,
  ): boolean {
    if (queue.bytes === 0) return false;
    if (timerFired || queue.immediate) return true;
    if (queue.bytes >= this.#maxChunkBytes) return true;
    if (isPriority && queue.bytes <= INTERACTIVE_BYTES && queue.interactivePending) return true;
    return now - queue.lastFlushAt >= this.#burstIdleMs;
  }

  #waterLimitFor(queue: MountQueue): number {
    // 单挂载独占通道、当前聚焦挂载，或与聚焦挂载观察同一底层终端的后台挂载允许使用完整高水位以跑满吞吐。
    if (this.#isFocusedTerminal(queue.mountId) || this.#knownMounts.size <= 1)
      return this.#options.highWaterBytes;
    return this.#options.bulkHighWaterBytes;
  }

  #isFocusedTerminal(mountId: number): boolean {
    if (this.#focusedMountId === undefined) return false;
    if (mountId === this.#focusedMountId) return true;
    const focusedKey = this.#knownMounts.get(this.#focusedMountId);
    return focusedKey !== undefined && focusedKey === this.#knownMounts.get(mountId);
  }

  #pump(timerFired: boolean): void {
    if (this.#disposed) return;
    let blockedByWater = false;
    let waitingDelayMs: number | undefined;

    while (!this.#disposed) {
      const now = Date.now();
      const nonEmpty: MountQueue[] = [];
      let hasBulkBacklog = false;
      for (const queue of this.#queues.values()) {
        if (queue.bytes === 0) continue;
        nonEmpty.push(queue);
        if (queue.bytes >= this.#maxChunkBytes && queue.mountId !== this.#focusedMountId)
          hasBulkBacklog = true;
      }
      if (nonEmpty.length === 0) {
        this.#clearTimer();
        return;
      }

      const priority: MountQueue[] = [];
      const normal: MountQueue[] = [];
      for (const queue of nonEmpty)
        if (this.#isPriorityMount(queue, now, hasBulkBacklog)) priority.push(queue);
        else normal.push(queue);

      // 优先检查聚焦/小包交互挂载：小包允许绕过普通刷屏水位插队直发，不被 drained() 饿死。
      let sent = false;
      blockedByWater = false;
      waitingDelayMs = undefined;

      for (const queue of priority) {
        if (!this.#isReadyToSend(queue, now, timerFired, true)) {
          waitingDelayMs =
            waitingDelayMs === undefined
              ? this.#batchWindowMs
              : Math.min(waitingDelayMs, this.#batchWindowMs);
          continue;
        }
        const canBypassWater = queue.bytes <= INTERACTIVE_BYTES;
        if (!canBypassWater && this.#pendingBytes >= this.#waterLimitFor(queue)) {
          blockedByWater = true;
          continue;
        }
        const bytesBefore = queue.bytes;
        this.#sendFromQueue(queue, now, canBypassWater ? queue.bytes : this.#maxBatchBytes);
        if (queue.mountId === this.#focusedMountId) {
          this.#interactiveYieldUntil = 0;
          if (bytesBefore >= this.#maxChunkBytes) this.#focusedLastBulkAt = now;
        }
        sent = true;
        break;
      }
      if (sent) continue;

      if (normal.length > 0) {
        const focusedStreamingBulk = now - this.#focusedLastBulkAt < FOCUSED_BULK_WINDOW_MS;
        const hasDifferentMount = normal.some((queue) => !this.#isFocusedTerminal(queue.mountId));
        const competingWithFocus =
          this.#focusedMountId !== undefined &&
          this.#knownMounts.size > 1 &&
          hasDifferentMount &&
          !focusedStreamingBulk;
        const bulkHoldUntil = competingWithFocus
          ? Math.max(this.#bulkResumeAt, this.#interactiveYieldUntil)
          : 0;
        if (bulkHoldUntil > now) {
          const remain = bulkHoldUntil - now;
          waitingDelayMs = waitingDelayMs === undefined ? remain : Math.min(waitingDelayMs, remain);
          break;
        }

        const start = this.#roundRobinCursor % normal.length;
        const multiBulk = competingWithFocus && (normal.length > 1 || this.#knownMounts.size > 1);
        const batchCap = multiBulk
          ? Math.min(this.#maxBatchBytes, this.#options.bulkHighWaterBytes)
          : this.#maxBatchBytes;
        const records: DownstreamRecord[] = [];
        const touched: MountQueue[] = [];
        let batchBytes = 0;

        for (let step = 0; step < normal.length && batchBytes < batchCap; step += 1) {
          const index = (start + step) % normal.length;
          const queue = normal[index];
          if (!queue) continue;
          if (!this.#isReadyToSend(queue, now, timerFired, false)) {
            waitingDelayMs =
              waitingDelayMs === undefined
                ? this.#batchWindowMs
                : Math.min(waitingDelayMs, this.#batchWindowMs);
            continue;
          }
          if (this.#pendingBytes + batchBytes >= this.#waterLimitFor(queue)) {
            blockedByWater = true;
            continue;
          }
          // 多路刷屏每次每挂载最多取 1 个 64 KiB 块，保证各路公平轮转且随时可被聚焦挂载插队。
          const perMountCap = multiBulk ? this.#maxChunkBytes : batchCap - batchBytes;
          while (queue.bytes > 0 && batchBytes < batchCap) {
            const take = Math.min(this.#maxChunkBytes, perMountCap, batchCap - batchBytes);
            if (take <= 0) break;
            const chunk = takeChunk(queue, take);
            records.push({ kind: "output", mountId: queue.mountId, data: chunk });
            batchBytes += chunk.byteLength;
            if (!touched.includes(queue)) touched.push(queue);
            if (multiBulk) break;
          }
        }

        if (records.length > 0) {
          this.#roundRobinCursor = (start + 1) % normal.length;
          this.#transmit(records);
          if (competingWithFocus) this.#bulkResumeAt = now + BULK_COMPETING_PACE_MS;
          for (const queue of touched) {
            queue.lastFlushAt = now;
            if (queue.bytes === 0) queue.immediate = false;
            this.#releaseWaiters(queue);
          }
          sent = true;
          continue;
        }
      }

      break;
    }

    if (this.#disposed) return;
    if (blockedByWater) this.#waitDrain();
    if (waitingDelayMs !== undefined && !blockedByWater) this.#armTimer(waitingDelayMs);
    else if (!this.#hasBuffered()) this.#clearTimer();
  }

  #sendFromQueue(queue: MountQueue, now: number, maxBytes: number): void {
    const records: DownstreamRecord[] = [];
    let batchBytes = 0;
    const limit = Math.max(1, maxBytes);
    while (queue.bytes > 0 && batchBytes < limit) {
      const chunk = takeChunk(queue, Math.min(this.#maxChunkBytes, limit - batchBytes));
      records.push({ kind: "output", mountId: queue.mountId, data: chunk });
      batchBytes += chunk.byteLength;
    }
    if (records.length === 0) return;
    this.#transmit(records);
    queue.lastFlushAt = now;
    if (queue.bytes === 0) {
      queue.interactivePending = false;
      queue.immediate = false;
    }
    this.#releaseWaiters(queue);
  }

  #transmit(records: readonly DownstreamRecord[]): void {
    const [first] = records;
    if (!first) return;
    const encoded =
      records.length === 1 ? encodeTerminalRecord(first) : encodeTerminalRecords(records);
    this.#pendingBytes = this.#options.send(encoded);
  }
}

/** 从挂载队列头部取出至多 `maxBytes` 字节；单块足够时零拷贝切片，多块时合并成连续缓冲。 */
function takeChunk(queue: MountQueue, maxBytes: number): Uint8Array {
  const first = queue.chunks[0];
  if (!first) return new Uint8Array(0);
  const firstAvailable = first.byteLength - queue.offset;
  if (firstAvailable >= maxBytes) {
    const slice =
      queue.offset === 0 && maxBytes === first.byteLength
        ? first
        : first.subarray(queue.offset, queue.offset + maxBytes);
    queue.offset += maxBytes;
    queue.bytes -= maxBytes;
    if (queue.offset >= first.byteLength) {
      queue.chunks.shift();
      queue.offset = 0;
    }
    return slice;
  }
  if (queue.chunks.length === 1) {
    const slice = queue.offset === 0 ? first : first.subarray(queue.offset);
    queue.chunks.shift();
    queue.offset = 0;
    queue.bytes = 0;
    return slice;
  }
  const total = Math.min(queue.bytes, maxBytes);
  const merged = new Uint8Array(total);
  let written = 0;
  while (written < total) {
    const head = queue.chunks[0];
    if (!head) break;
    const available = head.byteLength - queue.offset;
    const need = total - written;
    if (available <= need) {
      merged.set(queue.offset === 0 ? head : head.subarray(queue.offset), written);
      written += available;
      queue.chunks.shift();
      queue.offset = 0;
    } else {
      merged.set(head.subarray(queue.offset, queue.offset + need), written);
      written += need;
      queue.offset += need;
    }
  }
  queue.bytes -= written;
  return merged;
}
