// 远程差分的出帧节奏（SIGO-189）：Companion 内嵌的 Host 经中继把差分推给远端，链路有往返时延和限速。
// Host 的节拍模式每个 `ready` 最多出一批（ready 是一个许可，不计数）；这里替远端决定何时给 Host 发 ready：
// - 在途字节（已发出、远端还没确认收到的压缩字节）低于预算才放行，链路上的积压因此有上界；
// - 预算按时延自适应（LEDBAT 式）：确认往返贴着基线就加，往返涨过基线 + 目标排队时延就乘性减，
//   排队时延因此保持在几十到几百毫秒，前台终端的回显不会排在长队后面；
// - 同一订阅两次放行至少隔一个显示帧（60 帧封顶）；多个订阅按等待先后轮流放行。
// - 远端写类请求（按键、粘贴）之后，这个订阅的下一次放行不等间隔（SIGO-191，`nudge`）：回显不排在节流后面；
//   在途预算照样守。
// 远端每画完一帧回 ready 时带上「累计收到的压缩字节」，这里据此算往返与在途。

/** 预算下限：刷屏时一批压缩后约 2 KiB，低速链路上至少留两批在途，排队时延仍短。 */
export const REMOTE_BUDGET_MIN: number = 4 * 1024;
/** 预算上限：链路再快也不让单条通道积压超过这么多。 */
export const REMOTE_BUDGET_MAX: number = 1024 * 1024;
/** 起始预算。 */
export const REMOTE_BUDGET_START: number = 32 * 1024;
/** 同一订阅两次放行的最小间隔（毫秒）。 */
export const REMOTE_MIN_INTERVAL_MS: number = 16;
/** 超过基线这么多（毫秒）就算在排队；另按基线的四分之一放宽，长往返链路抖动更大。 */
const QUEUE_TARGET_MS = 25;
/** 往返基线的观察窗口：链路换了（比如切网）后，旧的最小值在这段时间后作废。 */
const MIN_RTT_WINDOW_MS = 10_000;

export interface RemotePacerOptions {
  now: () => number;
  /** 给 Host 发一次 ready。 */
  grant: (id: string) => void;
  setTimer: (run: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
}

export interface RemotePacerStats {
  /** 累计发出的压缩字节。 */
  readonly sent: number;
  /** 远端确认收到的累计字节。 */
  readonly acked: number;
  readonly inflight: number;
  readonly budget: number;
  /** 最近一次往返样本；还没有样本时为 0。 */
  readonly rttMs: number;
  readonly minRttMs: number;
  readonly grants: number;
}

interface Subscription {
  /** 已给 Host 放行、Host 还没出帧。订阅刚开始时 Host 视为已准备好收第一批。 */
  permit: boolean;
  lastGrant: number;
  /** 远端刚写过：下一次放行不等最小间隔（只一次）。 */
  urgent: boolean;
}

export class RemotePacer {
  readonly #options: RemotePacerOptions;
  readonly #subscriptions = new Map<string, Subscription>();
  /** 等放行的订阅，按开始等待的先后。 */
  readonly #waiting: string[] = [];
  /** 每次发出后的累计偏移与时刻，确认覆盖到它时取往返样本。 */
  readonly #samples: { offset: number; at: number }[] = [];
  #sent = 0;
  #acked = 0;
  #budget = REMOTE_BUDGET_START;
  #rtt = 0;
  #minRtt = Number.POSITIVE_INFINITY;
  #minRttAt = 0;
  #windowMin = Number.POSITIVE_INFINITY;
  #lastDecrease = Number.NEGATIVE_INFINITY;
  #grants = 0;
  #timer: unknown;

  constructor(options: RemotePacerOptions) {
    this.#options = options;
  }

  /** 新订阅：Host 已持有第一批的许可。 */
  open(id: string): void {
    this.#subscriptions.set(id, { permit: true, lastGrant: this.#options.now(), urgent: false });
  }

  close(id: string): void {
    this.#subscriptions.delete(id);
    const index = this.#waiting.indexOf(id);
    if (index >= 0) this.#waiting.splice(index, 1);
  }

  /** Host 为这个订阅出了帧：许可用掉了，排进等待放行。 */
  emitted(id: string): void {
    const subscription = this.#subscriptions.get(id);
    if (!subscription || !subscription.permit) return;
    subscription.permit = false;
    this.#waiting.push(id);
    this.#evaluate();
  }

  /** 远端对这个订阅的终端写了输入：下一次放行绕过最小间隔（不绕预算）。 */
  nudge(id: string): void {
    const subscription = this.#subscriptions.get(id);
    if (!subscription) return;
    subscription.urgent = true;
    this.#evaluate();
  }

  /** 压缩后的字节已写进链路。 */
  sent(bytes: number): void {
    this.#sent += bytes;
    this.#samples.push({ offset: this.#sent, at: this.#options.now() });
  }

  /** 远端确认累计收到 `received` 字节（只增；旧的或越界的值忽略多余部分）。 */
  ack(received: number): void {
    const acked = Math.min(received, this.#sent);
    if (acked > this.#acked) {
      this.#acked = acked;
      let sample: { offset: number; at: number } | undefined;
      while (this.#samples[0] && this.#samples[0].offset <= acked) sample = this.#samples.shift();
      if (sample) this.#adapt(this.#options.now() - sample.at);
    }
    this.#evaluate();
  }

  stats(): RemotePacerStats {
    return {
      sent: this.#sent,
      acked: this.#acked,
      inflight: this.#sent - this.#acked,
      budget: this.#budget,
      rttMs: this.#rtt,
      minRttMs: Number.isFinite(this.#minRtt) ? this.#minRtt : 0,
      grants: this.#grants,
    };
  }

  /** 按一次往返样本调预算。 */
  #adapt(rtt: number) {
    const now = this.#options.now();
    this.#rtt = rtt;
    this.#windowMin = Math.min(this.#windowMin, rtt);
    if (rtt <= this.#minRtt) {
      this.#minRtt = rtt;
      this.#minRttAt = now;
    } else if (now - this.#minRttAt > MIN_RTT_WINDOW_MS) {
      // 基线过期：换成上一个窗口里的最小值。
      this.#minRtt = this.#windowMin;
      this.#minRttAt = now;
      this.#windowMin = rtt;
    }
    const target = QUEUE_TARGET_MS + this.#minRtt / 4;
    if (rtt - this.#minRtt <= target) {
      this.#budget = Math.min(REMOTE_BUDGET_MAX, this.#budget + Math.max(4096, this.#budget / 8));
    } else if (now - this.#lastDecrease >= rtt) {
      // 每个往返最多减一次，免得一串晚到的确认把预算压到底。
      this.#budget = Math.max(REMOTE_BUDGET_MIN, Math.floor(this.#budget * 0.7));
      this.#lastDecrease = now;
    }
  }

  #evaluate() {
    if (this.#timer !== undefined) {
      this.#options.clearTimer(this.#timer);
      this.#timer = undefined;
    }
    const now = this.#options.now();
    let wait = Number.POSITIVE_INFINITY;
    for (let index = 0; index < this.#waiting.length;) {
      if (this.#sent - this.#acked >= this.#budget) return;
      const id = this.#waiting[index];
      const subscription = id === undefined ? undefined : this.#subscriptions.get(id);
      if (!id || !subscription) {
        this.#waiting.splice(index, 1);
        continue;
      }
      const due = subscription.urgent ? 0 : subscription.lastGrant + REMOTE_MIN_INTERVAL_MS - now;
      if (due > 0) {
        wait = Math.min(wait, due);
        index++;
        continue;
      }
      this.#waiting.splice(index, 1);
      subscription.permit = true;
      subscription.urgent = false;
      subscription.lastGrant = now;
      this.#grants++;
      this.#options.grant(id);
    }
    if (Number.isFinite(wait))
      this.#timer = this.#options.setTimer(() => {
        this.#timer = undefined;
        this.#evaluate();
      }, wait);
  }
}
