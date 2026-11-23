import { loadNumber, storeNumber, type StoredNumber } from "./storedNumber";

// 最近 length 个值的滑动窗口（含本根，SIGLA-1979）：`ta.highest / lowest / change / stdev / bb` 的状态。
// NaN 口径与 `ta.sma` 一致：窗口没满、或窗口里有 NaN，统计量为 NaN。Pine v6 的同名函数会跳过 na、往回多取值凑满窗口；
// 价格序列（`close` 等）没有 NaN，两种口径结果相同，差别只在「指标套指标且中间夹着 NaN」的情形。

export interface WindowSnapshot {
  readonly length: number;
  readonly window: readonly StoredNumber[];
}

export class RollingWindow {
  private readonly values: number[];
  private readonly length: number;

  constructor(length: number, values: readonly number[] = []) {
    this.length = length;
    this.values = [...values];
  }

  static restore(snapshot: WindowSnapshot): RollingWindow {
    return new RollingWindow(snapshot.length, snapshot.window.map(loadNumber));
  }

  snapshot(): WindowSnapshot {
    return { length: this.length, window: this.values.map(storeNumber) };
  }

  push(value: number): void {
    this.values.push(value);
    if (this.values.length > this.length) this.values.shift();
  }

  private get full(): boolean {
    return this.values.length === this.length;
  }

  highest(): number {
    return this.full ? Math.max(...this.values) : Number.NaN;
  }

  lowest(): number {
    return this.full ? Math.min(...this.values) : Number.NaN;
  }

  /** 最新值减最早值（窗口长 = 回看根数 + 1）。 */
  span(): number {
    const oldest = this.values[0];
    const newest = this.values.at(-1);
    return this.full && oldest !== undefined && newest !== undefined ? newest - oldest : Number.NaN;
  }

  /** 算术平均：与 `ta.sma` 同一种累加次序，`ta.bb` 的中轨与 `ta.sma` 逐位相同。 */
  mean(): number {
    if (!this.full) return Number.NaN;
    let sum = 0;
    for (const value of this.values) sum += value;
    return sum / this.length;
  }

  /** 标准差：biased = 总体（÷ N），否则样本（÷ N − 1）。 */
  stdev(biased: boolean): number {
    const mean = this.mean();
    if (Number.isNaN(mean)) return Number.NaN;
    let squares = 0;
    for (const value of this.values) squares += (value - mean) * (value - mean);
    return Math.sqrt(squares / (biased ? this.length : this.length - 1));
  }
}
