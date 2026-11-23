/**
 * createRafLatest — latest-wins rAF 合帧器（ADR-0015 行情层）。
 *
 * 把高频推送坍缩到渲染帧：一帧内多次 `push` 只在下一个 animation frame 调一次
 * `flush(最新值)`，中间值丢弃。适用于快照语义 channel（allMids / l2Book / assetCtx）。
 * 追加流（trades，中间值不可丢）用 {@link createRafAppend}。
 * 每帧一 flush 仍嫌快的源（成簇推送），用 {@link RafLatestOptions.minIntervalMs} 再加一道下限。
 *
 * 领域中立原语（ADR-0008 amendment「中立原语进 kernel」）：纯泛型、零 context 知识，
 * perps/spot/outcome 共用同一份合帧机制。
 */
export interface RafLatest<T> {
  push(value: T): void;
  /** 取消未 flush 的帧并清掉暂存值（feed 停机用）。 */
  cancel(): void;
}

export interface RafLatestOptions {
  /**
   * 两次 flush 的最小间隔（ms）。省略 / 0 = 每帧一 flush（既有行为，调用方零影响）。
   *
   * 给的是**每帧还嫌快**的源用：帧间隔中位数 1.2ms 的极度成簇推送下，rAF 合帧只坍缩到 ~52/s，
   * 仍远高于人眼可读的节奏（prediction 盘口实测，FINDINGS §J-3）。
   *
   * ⚠️ **仍由 rAF 驱动**（未到间隔就再排一帧继续等，不换 setTimeout）——后台标签页自动冻结
   * 这个性质是合帧层的立身之本，不能为了「更准的节流」丢掉。
   */
  readonly minIntervalMs?: number;
}

export function createRafLatest<T>(
  flush: (latest: T) => void,
  options: RafLatestOptions = {},
): RafLatest<T> {
  const minIntervalMs = options.minIntervalMs ?? 0;
  let latest: T | undefined;
  let frame: number | null = null;
  /** 上次 flush 的帧时刻；null = 还没 flush 过（首帧不节流，冷启动不该白等一个窗口）。 */
  let lastFlushAt: number | null = null;

  /**
   * 时基取 rAF 回调自带的帧时刻（`DOMHighResTimeStamp`），不读全局时钟：
   * 无外部依赖、测试里由驱动帧的一方说了算。
   */
  const onFrame = (now: number): void => {
    frame = null;
    if (lastFlushAt !== null && now - lastFlushAt < minIntervalMs) {
      // 窗口未满 ⇒ 继续排帧等待。期间的 push 只更新 latest，故等到的一定是最新值（trailing 不丢）。
      schedule();
      return;
    }
    lastFlushAt = now;
    // push 后必有 latest；cancel 会先取消 frame，不会走到这里
    flush(latest as T);
  };

  function schedule(): void {
    frame = requestAnimationFrame(onFrame);
  }

  return {
    push(value: T) {
      latest = value;
      if (frame !== null) return;
      schedule();
    },
    cancel() {
      if (frame !== null) {
        cancelAnimationFrame(frame);
        frame = null;
      }
      latest = undefined;
      lastFlushAt = null;
    },
  };
}
