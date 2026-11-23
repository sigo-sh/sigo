/**
 * createRafAppend — 追加流 rAF 合帧器（ADR-0015 行情层）。
 *
 * 与 {@link createRafLatest}（latest-wins，中间值可丢）相对：追加流（trades）的中间
 * 推送**不可丢**——rAF 期间 buffer 累积，一帧 flush 一批，保序不丢条。后台 tab 会
 * 暂停 rAF，因此同时安排一次性 timeout 兜底；任一先触发就取消另一个，不构成 polling。
 *
 * 领域中立原语（ADR-0008 amendment「中立原语进 kernel」）：纯泛型、零 context 知识。
 */
export interface RafAppend<T> {
  push(items: ReadonlyArray<T>): void;
  /** 取消未 flush 的帧并清空 buffer（feed 停机用）。 */
  cancel(): void;
}

const BACKGROUND_FLUSH_DELAY_MS = 1_000;

export function createRafAppend<T>(flush: (batch: ReadonlyArray<T>) => void): RafAppend<T> {
  let buffer: T[] = [];
  let frame: number | null = null;
  let fallbackTimer: ReturnType<typeof setTimeout> | null = null;

  function flushPending(): void {
    if (frame !== null) cancelAnimationFrame(frame);
    if (fallbackTimer !== null) clearTimeout(fallbackTimer);
    frame = null;
    fallbackTimer = null;
    const batch = buffer;
    buffer = [];
    if (batch.length > 0) flush(batch);
  }

  return {
    push(items: ReadonlyArray<T>) {
      if (items.length === 0) return;
      buffer.push(...items);
      if (frame !== null) return;
      frame = requestAnimationFrame(flushPending);
      fallbackTimer = setTimeout(flushPending, BACKGROUND_FLUSH_DELAY_MS);
    },
    cancel() {
      if (frame !== null) cancelAnimationFrame(frame);
      if (fallbackTimer !== null) clearTimeout(fallbackTimer);
      frame = null;
      fallbackTimer = null;
      buffer = [];
    },
  };
}
