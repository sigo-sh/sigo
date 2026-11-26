// 本机 core 断开后的自动重连（DeskStateCoreLost 画板「已重试 N 次，下次 N 秒后」）：指数退避，
// 1 → 2 → 4 → 8 → 16 → 30 秒封顶。只排时间和计数，真正的重读由调用方给的 retry 发起。
// React-free：工作台用 useSyncExternalStore 订阅快照，倒计时每秒刷新一次。

const FIRST_DELAY_MS = 1_000;
const MAX_DELAY_MS = 30_000;
const TICK_MS = 250;

/** 第 retries 次自动重试之前等多久（retries 从 0 计）。 */
export function reconnectDelay(retries: number): number {
  return Math.min(FIRST_DELAY_MS * 2 ** Math.max(0, retries), MAX_DELAY_MS);
}

export interface ReconnectSnapshot {
  /** 读不到本机 core，正在自动重连。 */
  lost: boolean;
  /** 这次断开以来已自动或手动重试的次数。 */
  retries: number;
  /** 离下一次重试还有几秒（向上取整）；正在重读时为 undefined。 */
  secondsLeft: number | undefined;
  /** 从断开恢复过几次：窗格据此重新连上终端流。 */
  recoveries: number;
}

const CONNECTED: ReconnectSnapshot = {
  lost: false,
  retries: 0,
  secondsLeft: undefined,
  recoveries: 0,
};

export class CoreReconnect {
  #snapshot = CONNECTED;
  readonly #listeners = new Set<() => void>();
  #timer: ReturnType<typeof setTimeout> | undefined;
  #ticker: ReturnType<typeof setInterval> | undefined;
  #nextAt = 0;
  #retry: (() => void) | undefined;

  readonly subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  readonly getSnapshot = () => this.#snapshot;

  /** 一次读取失败（且已不在读）：按已重试次数排下一次。已经排着的不重排。 */
  failed(retry: () => void) {
    this.#retry = retry;
    if (this.#timer) return;
    const delay = reconnectDelay(this.#snapshot.retries);
    this.#nextAt = Date.now() + delay;
    this.#timer = setTimeout(() => this.retryNow(), delay);
    this.#ticker = setInterval(() => this.#tick(), TICK_MS);
    this.#update({ lost: true, secondsLeft: Math.ceil(delay / 1000) });
  }

  /** 到点或用户点「立即重连」：计一次重试并重读。 */
  retryNow() {
    if (!this.#snapshot.lost) return;
    this.#clear();
    this.#update({ retries: this.#snapshot.retries + 1, secondsLeft: undefined });
    this.#retry?.();
  }

  /** 读取成功：清掉计数；从断开恢复时记一次恢复。 */
  succeeded() {
    if (!this.#snapshot.lost) return;
    this.#clear();
    this.#update({
      lost: false,
      retries: 0,
      secondsLeft: undefined,
      recoveries: this.#snapshot.recoveries + 1,
    });
  }

  dispose() {
    this.#clear();
    this.#listeners.clear();
  }

  #tick() {
    const secondsLeft = Math.max(0, Math.ceil((this.#nextAt - Date.now()) / 1000));
    if (secondsLeft !== this.#snapshot.secondsLeft) this.#update({ secondsLeft });
  }

  #clear() {
    clearTimeout(this.#timer);
    clearInterval(this.#ticker);
    this.#timer = undefined;
    this.#ticker = undefined;
  }

  #update(change: Partial<ReconnectSnapshot>) {
    this.#snapshot = { ...this.#snapshot, ...change };
    for (const listener of this.#listeners) listener();
  }
}
