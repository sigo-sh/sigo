// 合批器（ADR-0279 §2，SIGLA-2291）：群 DO → 分片（100 ms）与分片 → 群 DO（50 ms）共用。
// 静默后首条立即发；之后窗口内到达的合成一批，在窗口尾发；同一时刻至多一批在飞，下一批等它完成，保证顺序。
import { groupBatchFlushDelay } from "../../domain/group/groupFanout";

export interface GroupBatcher<T> {
  push(item: T): void;
}

export interface GroupBatcherDeps<T> {
  readonly windowMs: number;
  /** 发一批。失败由调用方自己记日志；这里吞掉，不卡后续批次。 */
  readonly flush: (items: T[]) => Promise<void>;
  readonly now?: () => number;
  readonly setTimer?: (fn: () => void, ms: number) => void;
}

export function createGroupBatcher<T>(deps: GroupBatcherDeps<T>): GroupBatcher<T> {
  const now = deps.now ?? Date.now;
  const setTimer = deps.setTimer ?? ((fn, ms) => void setTimeout(fn, ms));
  let queue: T[] = [];
  let lastFlushAt: number | null = null;
  let flushing = false;
  let timerArmed = false;

  const drain = async () => {
    flushing = true;
    const items = queue;
    queue = [];
    lastFlushAt = now();
    try {
      await deps.flush(items);
    } catch {
      // 调用方已记日志。
    }
    flushing = false;
    schedule();
  };

  function schedule() {
    if (flushing || timerArmed || queue.length === 0) return;
    const delay = groupBatchFlushDelay({ lastFlushAt, now: now(), windowMs: deps.windowMs });
    if (delay === 0) {
      void drain();
      return;
    }
    timerArmed = true;
    setTimer(() => {
      timerArmed = false;
      schedule();
    }, delay);
  }

  return {
    push(item) {
      queue.push(item);
      schedule();
    },
  };
}
