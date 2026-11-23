export interface OrderRecoveryRateBudget {
  tryConsume(weight: number, atMs: number): boolean;
}

interface WeightedRequest {
  readonly atMs: number;
  readonly weight: number;
}

interface SlidingWindowOrderRecoveryRateBudgetOptions {
  readonly maxWeight: number;
  readonly windowMs: number;
}

/** 跨提交共享的滑动窗口预算；额度不足时恢复保持 unknown，不排队挤过 deadline。 */
export class SlidingWindowOrderRecoveryRateBudget implements OrderRecoveryRateBudget {
  private readonly maxWeight: number;
  private readonly windowMs: number;
  private requests: ReadonlyArray<WeightedRequest> = [];

  constructor(options: SlidingWindowOrderRecoveryRateBudgetOptions) {
    if (!Number.isInteger(options.maxWeight) || options.maxWeight < 1) {
      throw new RangeError("Order recovery max weight must be a positive integer");
    }
    if (!Number.isInteger(options.windowMs) || options.windowMs < 1) {
      throw new RangeError("Order recovery window must be a positive integer");
    }
    this.maxWeight = options.maxWeight;
    this.windowMs = options.windowMs;
  }

  tryConsume(weight: number, atMs: number): boolean {
    if (!Number.isInteger(weight) || weight < 1 || weight > this.maxWeight) return false;
    const windowStartMs = atMs - this.windowMs;
    const active = this.requests.filter((request) => request.atMs > windowStartMs);
    const consumed = active.reduce((total, request) => total + request.weight, 0);
    this.requests = active;
    if (consumed + weight > this.maxWeight) return false;
    this.requests = [...active, { atMs, weight }];
    return true;
  }
}
