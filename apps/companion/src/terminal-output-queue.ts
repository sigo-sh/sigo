import type { DownstreamRecord } from "@sigo/terminals/contract";

export interface Waiter {
  readonly resolve: () => void;
  readonly cleanup: () => void;
}

export interface MountQueue {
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

export function createMountQueue(mountId: number, interactivePending: boolean): MountQueue {
  return {
    mountId,
    chunks: [],
    offset: 0,
    bytes: 0,
    lastFlushAt: Number.NEGATIVE_INFINITY,
    interactivePending,
    immediate: false,
    waiters: [],
  };
}

/** 取两个可选等待时长的较小值。 */
export function minDelay(a: number | undefined, b: number | undefined): number | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return Math.min(a, b);
}

/** 等待本挂载队列积压降到上限以下（或中止信号触发）。 */
export function waitQueueSpace(queue: MountQueue, signal: AbortSignal): Promise<void> {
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

/** 队列空间恢复或强制清理时唤醒全部等待者。 */
export function releaseWaiters(queue: MountQueue, force: boolean, limitBytes: number): void {
  if (queue.waiters.length === 0) return;
  if (!force && queue.bytes >= limitBytes) return;
  for (const waiter of queue.waiters.splice(0)) {
    waiter.cleanup();
    waiter.resolve();
  }
}

/** 丢弃队列全部未发字节并唤醒全部等待者。 */
export function clearMountQueue(queue: MountQueue, limitBytes: number): void {
  queue.chunks.length = 0;
  queue.offset = 0;
  queue.bytes = 0;
  releaseWaiters(queue, true, limitBytes);
}

/** 从挂载队列取出最多 `limit` 字节追加到记录数组，返回实际取出的字节数。 */
export function takeRecords(
  queue: MountQueue,
  records: DownstreamRecord[],
  limit: number,
  maxChunkBytes: number,
  singleChunk: boolean,
): number {
  let taken = 0;
  while (queue.bytes > 0 && taken < limit) {
    const size = Math.min(maxChunkBytes, limit - taken);
    if (size <= 0) break;
    const chunk = takeChunk(queue, size);
    records.push({ kind: "output", mountId: queue.mountId, data: chunk });
    taken += chunk.byteLength;
    if (singleChunk) break;
  }
  return taken;
}

/** 从挂载队列头部取出至多 `maxBytes` 字节；单块足够时零拷贝切片，多块时合并成连续缓冲。 */
export function takeChunk(queue: MountQueue, maxBytes: number): Uint8Array {
  const first = queue.chunks[0];
  if (!first) return new Uint8Array(0);
  const firstAvailable = first.byteLength - queue.offset;
  if (firstAvailable >= maxBytes) return sliceHead(queue, first, maxBytes);
  if (queue.chunks.length === 1) return sliceHead(queue, first, firstAvailable);
  return mergeChunks(queue, Math.min(queue.bytes, maxBytes));
}

function sliceHead(queue: MountQueue, head: Uint8Array, length: number): Uint8Array {
  const slice =
    queue.offset === 0 && length === head.byteLength
      ? head
      : head.subarray(queue.offset, queue.offset + length);
  queue.offset += length;
  queue.bytes -= length;
  if (queue.offset >= head.byteLength) {
    queue.chunks.shift();
    queue.offset = 0;
  }
  return slice;
}

function mergeChunks(queue: MountQueue, total: number): Uint8Array {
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
