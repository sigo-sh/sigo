import {
  encodeTerminalRecord,
  encodeTerminalRecords,
  MAX_TERMINAL_OUTPUT_CHUNK_BYTES,
  type DownstreamRecord,
} from "@sigo/terminals/contract";

import {
  clearMountQueue,
  createMountQueue,
  minDelay,
  releaseWaiters,
  takeRecords,
  waitQueueSpace,
  type MountQueue,
} from "./terminal-output-queue.ts";

// 终端数据通道下行输出调度器（SIGO-323）：
// 1. 短窗口微批合包（≤1 ms 或满 64 KiB），空载首包与交互回显 0 ms 直发。
// 2. 聚焦/小包优先出队，多挂载竞争时对非聚焦刷屏施加紧凑水位与 4 ms 节拍；
//    聚焦小包与已扣减中继预算的 immediate 项不受其阻塞。
// 3. 同一 mountId 严格保序，支持 size/unmounted 前同步 flush、unmount 丢弃与 dispose 清理。

const DEFAULT_BATCH_WINDOW_MS = 1;
const DEFAULT_BURST_IDLE_MS = 4;
const DEFAULT_MAX_BATCH_BYTES = 256 * 1024;
const DEFAULT_MOUNT_QUEUE_LIMIT_BYTES = 128 * 1024;
// 交互小包插队阈值（4 KiB）、多挂载竞争刷屏节拍（4 ms）、输入让路窗（16 ms）与聚焦自刷屏免节流窗（50 ms）。
const INTERACTIVE_BYTES = 4 * 1024;
const BULK_COMPETING_PACE_MS = 4;
const INTERACTIVE_YIELD_MS = 16;
const FOCUSED_BULK_WINDOW_MS = 50;

export interface OutputSchedulerOptions {
  send(bytes: Uint8Array): number;
  drained(): Promise<void>;
  highWaterBytes: number;
  bulkHighWaterBytes: number;
  maxChunkBytes?: number;
  maxBatchBytes?: number;
  batchWindowMs?: number;
  burstIdleMs?: number;
  mountQueueLimitBytes?: number;
}

/** 单轮未发出时的等待原因；发出数据时返回 undefined。 */
interface WaitState {
  readonly blockedByWater: boolean;
  readonly bypassDelayMs: number | undefined;
  readonly waterDelayMs: number | undefined;
}

export class TerminalOutputScheduler {
  readonly #options: OutputSchedulerOptions;
  readonly #maxChunkBytes: number;
  readonly #maxBatchBytes: number;
  readonly #batchWindowMs: number;
  readonly #burstIdleMs: number;
  readonly #mountQueueLimitBytes: number;
  readonly #queues = new Map<number, MountQueue>();
  /** 已登记挂载对应的底层终端键（同一终端在后台 Space 重复挂载时不互相节流）。 */
  readonly #knownMounts = new Map<number, string>();
  #focusedMountId: number | undefined;
  #focusedLastBulkAt = Number.NEGATIVE_INFINITY;
  #pendingBytes = 0;
  /** 每次经 send 或 notePending 更新待写字节时递增，避免 drained() 误清零其间新发送的水位。 */
  #pendingSeq = 0;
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

  registerMount(mountId: number, terminalKey: string = String(mountId)): void {
    this.#knownMounts.set(mountId, terminalKey);
  }

  /** 收到 input / image / 可见 take：标记聚焦挂载，并让其下一次小包回显 0 ms 直发。 */
  markInteractive(mountId: number, yieldBulk: boolean = true): void {
    this.#focusedMountId = mountId;
    if (yieldBulk) this.#interactiveYieldUntil = Date.now() + INTERACTIVE_YIELD_MS;
    const queue = this.#queues.get(mountId);
    if (!queue) return;
    queue.interactivePending = true;
    if (queue.bytes > 0) this.#pump(false);
  }

  clearFocus(mountId: number): void {
    if (this.#focusedMountId === mountId) this.#focusedMountId = undefined;
  }

  /** 同步控制记录发出后的传输待写字节数。 */
  notePending(pending: number): void {
    this.#pendingBytes = pending;
    this.#pendingSeq += 1;
  }

  /** 投递终端输出字节；积压超上限时返回 Promise 施加背压，同一挂载内严格保序。 */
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
    return waitQueueSpace(queue, signal);
  }

  /** 发 size 或自然结束 unmounted 之前，把该挂载缓冲里的输出立刻按序刷出。 */
  flushMount(mountId: number): void {
    if (this.#disposed) return;
    const queue = this.#queues.get(mountId);
    if (!queue || queue.bytes === 0) return;
    const now = Date.now();
    while (!this.#disposed && queue.bytes > 0) this.#sendFromQueue(queue, now, this.#maxBatchBytes);
    queue.interactivePending = false;
    queue.immediate = false;
    this.#clearTimerIfEmpty();
  }

  /** 客户端主动 unmount：丢弃该挂载尚未发出的缓冲并清理焦点。 */
  dropMount(mountId: number): void {
    this.#knownMounts.delete(mountId);
    this.clearFocus(mountId);
    const queue = this.#queues.get(mountId);
    if (!queue) return;
    clearMountQueue(queue, this.#mountQueueLimitBytes);
    this.#queues.delete(mountId);
    this.#clearTimerIfEmpty();
  }

  /** 通道结束或断开：取消微批定时器，清空全部缓冲并唤醒等待者。 */
  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#clearTimer();
    for (const queue of this.#queues.values()) clearMountQueue(queue, this.#mountQueueLimitBytes);
    this.#queues.clear();
    this.#knownMounts.clear();
    this.#focusedMountId = undefined;
  }

  #queueOf(mountId: number): MountQueue {
    const existing = this.#queues.get(mountId);
    if (existing) return existing;
    const created = createMountQueue(mountId, mountId === this.#focusedMountId);
    this.#queues.set(mountId, created);
    return created;
  }

  #clearTimerIfEmpty(): void {
    for (const queue of this.#queues.values()) if (queue.bytes > 0) return;
    this.#clearTimer();
  }

  #clearTimer(): void {
    if (this.#batchTimer === undefined) return;
    clearTimeout(this.#batchTimer);
    this.#batchTimer = undefined;
    this.#batchTimerAt = Number.POSITIVE_INFINITY;
  }

  #armTimer(delayMs: number): void {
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
    const startSeq = this.#pendingSeq;
    void this.#options.drained().then(() => {
      this.#draining = false;
      // 仅当等待期间未出现新的 send / notePending 更新时归零；若有新写入则保留其最新水位。
      if (this.#pendingSeq === startSeq) this.#pendingBytes = 0;
      if (!this.#disposed) this.#pump(true);
    });
  }

  #isReady(queue: MountQueue, now: number, timerFired: boolean, isPriority: boolean): boolean {
    if (queue.bytes === 0) return false;
    if (timerFired || queue.immediate || queue.bytes >= this.#maxChunkBytes) return true;
    if (isPriority && queue.bytes <= INTERACTIVE_BYTES && queue.interactivePending) return true;
    return now - queue.lastFlushAt >= this.#burstIdleMs;
  }

  #waterLimitFor(queue: MountQueue): number {
    // 已扣减中继预算的 immediate 项、单挂载独占通道或当前聚焦终端允许使用完整高水位。
    if (queue.immediate || this.#isFocusedTerminal(queue.mountId) || this.#knownMounts.size <= 1)
      return this.#options.highWaterBytes;
    return this.#options.bulkHighWaterBytes;
  }

  #isFocusedTerminal(mountId: number): boolean {
    if (this.#focusedMountId === undefined) return false;
    if (mountId === this.#focusedMountId) return true;
    const focusedKey = this.#knownMounts.get(this.#focusedMountId);
    return focusedKey !== undefined && focusedKey === this.#knownMounts.get(mountId);
  }

  #partitionQueues(now: number): { priority: MountQueue[]; normal: MountQueue[] } {
    const nonEmpty: MountQueue[] = [];
    let hasBulkBacklog = false;
    for (const queue of this.#queues.values()) {
      if (queue.bytes === 0) continue;
      nonEmpty.push(queue);
      if (queue.bytes >= this.#maxChunkBytes && queue.mountId !== this.#focusedMountId)
        hasBulkBacklog = true;
    }
    const priority: MountQueue[] = [];
    const normal: MountQueue[] = [];
    for (const queue of nonEmpty) {
      const isPriority =
        queue.mountId === this.#focusedMountId ||
        queue.interactivePending ||
        (hasBulkBacklog &&
          queue.bytes <= INTERACTIVE_BYTES &&
          now - queue.lastFlushAt >= this.#burstIdleMs);
      (isPriority ? priority : normal).push(queue);
    }
    return { priority, normal };
  }

  /** 优先出队聚焦/小包挂载；小包可绕过刷屏水位，微批等待独立于刷屏背压。 */
  #pumpPriority(
    priority: readonly MountQueue[],
    now: number,
    timerFired: boolean,
  ): WaitState | undefined {
    let blockedByWater = false;
    let bypassDelayMs: number | undefined;
    let waterDelayMs: number | undefined;
    for (const queue of priority) {
      const canBypassWater = queue.bytes <= INTERACTIVE_BYTES;
      if (!this.#isReady(queue, now, timerFired, true)) {
        if (canBypassWater) bypassDelayMs = minDelay(bypassDelayMs, this.#batchWindowMs);
        else waterDelayMs = minDelay(waterDelayMs, this.#batchWindowMs);
        continue;
      }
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
      return undefined;
    }
    return { blockedByWater, bypassDelayMs, waterDelayMs };
  }

  #isCompeting(normal: readonly MountQueue[], now: number): boolean {
    return (
      this.#focusedMountId !== undefined &&
      this.#knownMounts.size > 1 &&
      now - this.#focusedLastBulkAt >= FOCUSED_BULK_WINDOW_MS &&
      normal.some((queue) => !this.#isFocusedTerminal(queue.mountId))
    );
  }

  /** 轮转取块发送普通/刷屏挂载；已扣减预算的 immediate 项豁免竞争节拍与紧凑水位。 */
  #pumpNormal(
    normal: readonly MountQueue[],
    now: number,
    timerFired: boolean,
  ): WaitState | undefined {
    const competing = this.#isCompeting(normal, now);
    const holdUntil = competing ? Math.max(this.#bulkResumeAt, this.#interactiveYieldUntil) : 0;
    const start = this.#roundRobinCursor % normal.length;
    const records: DownstreamRecord[] = [];
    const touched: MountQueue[] = [];
    let batchBytes = 0;
    let blockedByWater = false;
    let waterDelayMs: number | undefined;
    let sentCompeting = false;

    for (let step = 0; step < normal.length && batchBytes < this.#maxBatchBytes; step += 1) {
      const queue = normal[(start + step) % normal.length];
      if (!queue) continue;
      const queueCompeting = competing && !queue.immediate;
      if (queueCompeting && holdUntil > now) {
        waterDelayMs = minDelay(waterDelayMs, holdUntil - now);
        continue;
      }
      if (!this.#isReady(queue, now, timerFired, false)) {
        waterDelayMs = minDelay(waterDelayMs, this.#batchWindowMs);
        continue;
      }
      if (this.#pendingBytes + batchBytes >= this.#waterLimitFor(queue)) {
        blockedByWater = true;
        continue;
      }
      const cap = queueCompeting
        ? Math.min(this.#maxBatchBytes, this.#options.bulkHighWaterBytes)
        : this.#maxBatchBytes;
      if (batchBytes >= cap) continue;
      const limit = queueCompeting
        ? Math.min(this.#maxChunkBytes, cap - batchBytes)
        : cap - batchBytes;
      const taken = takeRecords(queue, records, limit, this.#maxChunkBytes, queueCompeting);
      if (taken === 0) continue;
      batchBytes += taken;
      touched.push(queue);
      if (queueCompeting) sentCompeting = true;
    }

    if (records.length === 0) return { blockedByWater, bypassDelayMs: undefined, waterDelayMs };
    this.#roundRobinCursor = (start + 1) % normal.length;
    this.#transmit(records);
    if (sentCompeting) this.#bulkResumeAt = now + BULK_COMPETING_PACE_MS;
    for (const queue of touched) {
      queue.lastFlushAt = now;
      if (queue.bytes === 0) queue.immediate = false;
      releaseWaiters(queue, this.#disposed, this.#mountQueueLimitBytes);
    }
    return undefined;
  }

  #pump(timerFired: boolean): void {
    if (this.#disposed) return;
    let blockedByWater = false;
    let bypassDelayMs: number | undefined;
    let waterDelayMs: number | undefined;

    while (!this.#disposed) {
      const now = Date.now();
      const { priority, normal } = this.#partitionQueues(now);
      if (priority.length === 0 && normal.length === 0) return this.#clearTimer();
      const prioWait = this.#pumpPriority(priority, now, timerFired);
      if (!prioWait) continue;
      ({ blockedByWater, bypassDelayMs, waterDelayMs } = prioWait);
      if (normal.length > 0) {
        const normalWait = this.#pumpNormal(normal, now, timerFired);
        if (!normalWait) continue;
        blockedByWater ||= normalWait.blockedByWater;
        waterDelayMs = minDelay(waterDelayMs, normalWait.waterDelayMs);
      }
      break;
    }

    if (this.#disposed) return;
    if (blockedByWater) this.#waitDrain();
    // 即使普通刷屏受水位阻塞，只要存在可绕过水位的聚焦小包在微批窗内，仍须武装定时器以免被 drained() 饿死。
    const timerDelay = blockedByWater ? bypassDelayMs : minDelay(bypassDelayMs, waterDelayMs);
    if (timerDelay !== undefined) this.#armTimer(timerDelay);
    else this.#clearTimerIfEmpty();
  }

  #sendFromQueue(queue: MountQueue, now: number, maxBytes: number): void {
    const records: DownstreamRecord[] = [];
    takeRecords(queue, records, Math.max(1, maxBytes), this.#maxChunkBytes, false);
    if (records.length === 0) return;
    this.#transmit(records);
    queue.lastFlushAt = now;
    if (queue.bytes === 0) {
      queue.interactivePending = false;
      queue.immediate = false;
    }
    releaseWaiters(queue, this.#disposed, this.#mountQueueLimitBytes);
  }

  #transmit(records: readonly DownstreamRecord[]): void {
    const [first] = records;
    if (!first) return;
    const encoded =
      records.length === 1 ? encodeTerminalRecord(first) : encodeTerminalRecords(records);
    this.#pendingBytes = this.#options.send(encoded);
    this.#pendingSeq += 1;
  }
}
