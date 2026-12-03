// 数据通道的输出流量上限（ADR-0028「挂载策略」）：客户端用 budget 记录声明每秒字节数，Companion 按它延后转发
// 终端输出。令牌桶，容量为一秒的额度；超出时按请求先后排队放行，字节不丢、不乱序，只是变慢。
// 哪些终端挂着由客户端的挂载策略决定（当前 Space 全挂、最近访问 8 个）；挂着的终端合起来仍超出时，各挂载按到达先后
// 轮流拿额度，画面完整但变慢，不断流。

export class OutputBudget {
  readonly #bytesPerSecond: number;
  #tokens: number;
  #at: number;
  #turn: Promise<void> = Promise.resolve();

  constructor(bytesPerSecond: number) {
    this.#bytesPerSecond = bytesPerSecond;
    this.#tokens = bytesPerSecond;
    this.#at = Date.now();
  }

  /** 等到可以再发 `bytes` 字节；`signal` 中止时以它的原因拒绝。 */
  take(bytes: number, signal: AbortSignal): Promise<void> {
    const turn = this.#turn.then(() => this.#wait(bytes, signal));
    this.#turn = turn.catch(() => undefined);
    return turn;
  }

  async #wait(bytes: number, signal: AbortSignal) {
    signal.throwIfAborted();
    const now = Date.now();
    this.#tokens = Math.min(
      this.#bytesPerSecond,
      this.#tokens + ((now - this.#at) * this.#bytesPerSecond) / 1000,
    );
    this.#at = now;
    this.#tokens -= bytes;
    if (this.#tokens >= 0) return;
    const ms = Math.ceil((-this.#tokens * 1000) / this.#bytesPerSecond);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        signal.removeEventListener("abort", abort);
        resolve();
      }, ms);
      const abort = () => {
        clearTimeout(timer);
        reject(signal.reason);
      };
      signal.addEventListener("abort", abort, { once: true });
    });
  }
}
