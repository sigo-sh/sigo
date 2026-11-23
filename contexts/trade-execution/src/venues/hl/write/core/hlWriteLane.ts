// HL 写的签名车道（ADR-0218 §6）：每（venue, 网络）一条串行队列 + 同一签名者的单调 nonce。下单 / 平仓（`HlOrderPipeline`）与
// 撤单（`HlCancelPipeline`）共用同一条——委托 key 是同一把，nonce 必须跨 tool 单调、提交不能并发插队。所有者 DO 里只有一个实例。
// 判官：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/nonces-and-api-wallets（nonce = 毫秒时间戳、单调递增）

export class HlWriteLane {
  private readonly queues = new Map<string, Promise<unknown>>();
  private lastNonce = 0;
  private readonly now: () => Date;

  constructor(now: () => Date) {
    this.now = now;
  }

  /** 在 `key`（`hl:<network>`）的串行队列里跑：前一个结束（成败都算）才开始。 */
  serial<T>(key: string, run: () => Promise<T>): Promise<T> {
    const tail = this.queues.get(key) ?? Promise.resolve();
    const next = tail.then(run, run);
    this.queues.set(
      key,
      next.catch(() => undefined),
    );
    return next;
  }

  nextNonce(): number {
    this.lastNonce = Math.max(this.now().getTime(), this.lastNonce + 1);
    return this.lastNonce;
  }
}
