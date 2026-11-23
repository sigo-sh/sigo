/**
 * HttpFallbackPolls —— WS 订阅 `lost` 时（配额挂起 / 非瞬时失效，ADR-0324 决定 2 / 5）的 HTTP 轮询降级，
 * 以及降级期间的新鲜度：轮询成功即 `fresh`，超 `staleAfterMs(周期)` 无成功转 `stale`，与 transport 对周期
 * channel 的判据同一公式。按 key 登记；在轮询表里 ⇒ 新鲜度看轮询，否则看 WS。
 */
import {
  staleAfterMs,
  type FeedFreshness,
  type FreshnessSource,
  type Unsubscribe,
} from "@sigla/shared-kernel";

interface PollRecord {
  freshness: FeedFreshness;
}

export interface FallbackPoll {
  readonly intervalMs: number;
  /** 读一次并投递；`stopped()` 为真时不得投递。返回 `true` = 本轮读到成形数据。 */
  readonly readOnce: (stopped: () => boolean) => Promise<boolean>;
}

export class HttpFallbackPolls {
  private readonly polls = new Map<string, PollRecord>();
  private readonly listeners = new Map<string, Set<() => void>>();

  /** `key` 的新鲜度：轮询期间看轮询，否则看 `ws`。句柄跨订阅周期有效、随 WS ⇄ HTTP 切换。 */
  freshnessOf(key: string, ws: FreshnessSource): FreshnessSource {
    return {
      getSnapshot: () => this.polls.get(key)?.freshness ?? ws.getSnapshot(),
      subscribe: (listener) => {
        const offWs = ws.subscribe(listener);
        const listeners = this.listeners.get(key) ?? new Set();
        this.listeners.set(key, listeners);
        listeners.add(listener);
        return () => {
          offWs();
          listeners.delete(listener);
          if (listeners.size === 0) this.listeners.delete(key);
        };
      },
    };
  }

  /**
   * 开始轮询 `key`：立即一次、之后每 `intervalMs`。单次失败不改状态，由 stale 计时器兜底；上一轮未回
   * 不发新一轮（慢响应不叠请求，也不会让旧响应晚到盖掉新数据）。
   */
  start(key: string, poll: FallbackPoll): Unsubscribe {
    const record: PollRecord = { freshness: "stale" };
    this.polls.set(key, record);
    this.notify(key);
    const staleMs = staleAfterMs({ cadenceMs: poll.intervalMs });
    let stopped = false;
    let staleTimer: ReturnType<typeof setTimeout> | undefined;
    const setFreshness = (next: FeedFreshness): void => {
      if (record.freshness === next) return;
      record.freshness = next;
      this.notify(key);
    };
    let inFlight = false;
    const tick = (): void => {
      if (inFlight) return;
      inFlight = true;
      void poll
        .readOnce(() => stopped)
        .then((ok) => {
          if (!ok || stopped) return;
          setFreshness("fresh");
          clearTimeout(staleTimer);
          staleTimer = setTimeout(() => setFreshness("stale"), staleMs);
        })
        .catch(() => undefined)
        .finally(() => {
          inFlight = false;
        });
    };
    tick();
    const interval = setInterval(tick, poll.intervalMs);
    return () => {
      stopped = true;
      clearInterval(interval);
      clearTimeout(staleTimer);
      if (this.polls.get(key) === record) {
        this.polls.delete(key);
        this.notify(key);
      }
    };
  }

  private notify(key: string): void {
    for (const listener of [...(this.listeners.get(key) ?? [])]) listener();
  }
}
