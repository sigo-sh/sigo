import type { Series, SeriesLike, TaApi } from "./dsl";
import { RollingWindow, type WindowSnapshot } from "./rollingWindow";
import { ScriptError } from "./scriptError";
import { loadNumber, storeNumber, type StoredNumber } from "./storedNumber";

// `ta.*` 指标库（信号层，number；ADR-0226）。语义对齐 Pine v6 内置实现：
// - sma：最近 length 个值的算术平均，不足或含 NaN 时为 NaN
// - ema：α = 2 / (length + 1)，以首个满窗 SMA 作种子（Pine `ta.ema`）
// - rsi：Wilder 平滑（rma，α = 1 / length，SMA 种子）；down = 0 → 100，up = 0 → 0（Pine `ta.rsi`）
// - crossover / crossunder：本根越过、上一根未越过（Pine `ta.crossover` / `ta.crossunder`）
// SIGLA-1979 补齐（窗口类的 NaN 口径同 sma，见 rollingWindow.ts）：
// - highest / lowest：最近 length 根（含本根）的最高 / 最低（Pine `ta.highest` / `ta.lowest`）
// - change：本根减 length 根之前（缺省 1，Pine `ta.change`）
// - stdev：总体标准差（biased 缺省 true，÷ N；false 为样本，÷ N − 1，Pine `ta.stdev`）
// - rma：Wilder 平滑，即 rsi 内部那一种（Pine `ta.rma`）
// - tr：max(high − low, |high − 前收|, |low − 前收|)；没有前一根时 handleNa 为 true 取 high − low，否则 NaN
//   （Pine 的 `ta.tr` 变量 = `ta.tr(false)`）
// - atr：rma(tr(true), length)（Pine `ta.atr`）
// - bb：[sma, sma + mult·stdev, sma − mult·stdev]，stdev 为总体（Pine `ta.bb`）
// - macd：[ema(fast) − ema(slow), 它的 ema(signal), 两者之差]（Pine `ta.macd`）
// 参考：https://www.tradingview.com/pine-script-reference/v6/#fun_ta.rsi（同页 `#fun_ta.<名字>` 是各函数）
//
// 指标实例按调用顺序领取（见 dsl.ts `TaApi`）：每根 K 线脚本从头跑一遍，第 k 次调用领第 k 个实例。

const MAX_LENGTH = 5000;

function valueOf(source: SeriesLike): number {
  return typeof source === "number" ? source : source.at(0);
}

function checkLength(name: string, length: number): void {
  if (!Number.isInteger(length) || length < 1 || length > MAX_LENGTH) {
    throw new ScriptError(
      "invalid_argument",
      `ta.${name}: length must be an integer between 1 and ${MAX_LENGTH}, got ${String(length)}`,
    );
  }
}

function checkBoolean(name: string, argument: string, value: unknown): void {
  if (typeof value !== "boolean") {
    throw new ScriptError(
      "invalid_argument",
      `ta.${name}: ${argument} must be true or false, got ${String(value)}`,
    );
  }
}

function checkFinite(name: string, argument: string, value: unknown): void {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new ScriptError(
      "invalid_argument",
      `ta.${name}: ${argument} must be a finite number, got ${String(value)}`,
    );
  }
}

// 指标状态的落盘格式见 storedNumber.ts。

interface SmaSnapshot {
  readonly length: number;
  readonly window: readonly StoredNumber[];
}

interface SmoothingSnapshot {
  readonly alpha: number;
  readonly seed: SmaSnapshot;
  readonly previous: StoredNumber;
}

/**
 * 一个指标实例的快照：调用顺序上的键（换顺序要报错）+ 它的状态。`scope`：所属的独立命名空间（SIG-202，结构化策略里每处自定义
 * 观察点一个）；没有 = 脚本自身按调用顺序的实例表（旧快照都没有这一项）。
 */
export type IndicatorSnapshot = IndicatorStateSnapshot & { readonly scope?: string };

type IndicatorStateSnapshot =
  | { readonly key: string; readonly type: "sma"; readonly sma: SmaSnapshot }
  | { readonly key: string; readonly type: "smoothing"; readonly smoothing: SmoothingSnapshot }
  | {
      readonly key: string;
      readonly type: "rsi";
      readonly last: StoredNumber;
      readonly up: SmoothingSnapshot;
      readonly down: SmoothingSnapshot;
    }
  | {
      readonly key: string;
      readonly type: "cross";
      readonly direction: "over" | "under";
      readonly previousA: StoredNumber;
      readonly previousB: StoredNumber;
    }
  | { readonly key: string; readonly type: "window"; readonly window: WindowSnapshot }
  | {
      readonly key: string;
      readonly type: "macd";
      readonly fast: SmoothingSnapshot;
      readonly slow: SmoothingSnapshot;
      readonly signal: SmoothingSnapshot;
    };

/** 滑动窗口均值。 */
class Sma {
  private readonly window: number[];
  private readonly length: number;

  constructor(length: number, window: readonly number[] = []) {
    this.length = length;
    this.window = [...window];
  }

  static restore(snapshot: SmaSnapshot): Sma {
    return new Sma(snapshot.length, snapshot.window.map(loadNumber));
  }

  snapshot(): SmaSnapshot {
    return { length: this.length, window: this.window.map(storeNumber) };
  }

  update(value: number): number {
    this.window.push(value);
    if (this.window.length > this.length) this.window.shift();
    if (this.window.length < this.length) return Number.NaN;
    let sum = 0;
    for (const item of this.window) sum += item;
    return sum / this.length;
  }
}

/** 指数平滑：首个满窗 SMA 作种子，之后 `α·x + (1−α)·prev`；种子之后遇 NaN 输入返回 NaN、保留前值。 */
class Smoothing {
  private readonly seed: Sma;
  private readonly alpha: number;
  private previous: number;

  constructor(length: number, alpha: number, seed = new Sma(length), previous = Number.NaN) {
    this.seed = seed;
    this.alpha = alpha;
    this.previous = previous;
  }

  static restore(snapshot: SmoothingSnapshot): Smoothing {
    const seed = Sma.restore(snapshot.seed);
    return new Smoothing(snapshot.seed.length, snapshot.alpha, seed, loadNumber(snapshot.previous));
  }

  snapshot(): SmoothingSnapshot {
    return { alpha: this.alpha, seed: this.seed.snapshot(), previous: storeNumber(this.previous) };
  }

  update(value: number): number {
    if (Number.isNaN(this.previous)) {
      this.previous = this.seed.update(value);
      return this.previous;
    }
    if (Number.isNaN(value)) return Number.NaN;
    this.previous = this.alpha * value + (1 - this.alpha) * this.previous;
    return this.previous;
  }
}

class Rsi {
  private last: number;
  private readonly up: Smoothing;
  private readonly down: Smoothing;

  constructor(
    length: number,
    up = new Smoothing(length, 1 / length),
    down = new Smoothing(length, 1 / length),
    last = Number.NaN,
  ) {
    this.up = up;
    this.down = down;
    this.last = last;
  }

  static restore(snapshot: Extract<IndicatorSnapshot, { type: "rsi" }>): Rsi {
    return new Rsi(
      snapshot.up.seed.length,
      Smoothing.restore(snapshot.up),
      Smoothing.restore(snapshot.down),
      loadNumber(snapshot.last),
    );
  }

  snapshot(key: string): IndicatorSnapshot {
    return {
      key,
      type: "rsi",
      last: storeNumber(this.last),
      up: this.up.snapshot(),
      down: this.down.snapshot(),
    };
  }

  update(value: number): number {
    const change = value - this.last;
    this.last = value;
    const up = this.up.update(Math.max(change, 0));
    const down = this.down.update(-Math.min(change, 0));
    if (down === 0) return 100;
    if (up === 0) return 0;
    return 100 - 100 / (1 + up / down);
  }
}

class Cross {
  private previousA: number;
  private previousB: number;
  private readonly direction: "over" | "under";

  constructor(direction: "over" | "under", previousA = Number.NaN, previousB = Number.NaN) {
    this.direction = direction;
    this.previousA = previousA;
    this.previousB = previousB;
  }

  static restore(snapshot: Extract<IndicatorSnapshot, { type: "cross" }>): Cross {
    return new Cross(
      snapshot.direction,
      loadNumber(snapshot.previousA),
      loadNumber(snapshot.previousB),
    );
  }

  snapshot(key: string): IndicatorSnapshot {
    return {
      key,
      type: "cross",
      direction: this.direction,
      previousA: storeNumber(this.previousA),
      previousB: storeNumber(this.previousB),
    };
  }

  update(a: number, b: number): boolean {
    const crossed =
      this.direction === "over"
        ? a > b && this.previousA <= this.previousB
        : a < b && this.previousA >= this.previousB;
    this.previousA = a;
    this.previousB = b;
    return crossed;
  }
}

/** MACD：快慢两条 EMA 之差，再对差做一条 EMA 作信号线（信号线的 SMA 种子取差的前 signal 个有效值）。 */
class Macd {
  private readonly fast: Smoothing;
  private readonly slow: Smoothing;
  private readonly signal: Smoothing;

  constructor(fast: Smoothing, slow: Smoothing, signal: Smoothing) {
    this.fast = fast;
    this.slow = slow;
    this.signal = signal;
  }

  static create(fastLength: number, slowLength: number, signalLength: number): Macd {
    return new Macd(
      new Smoothing(fastLength, 2 / (fastLength + 1)),
      new Smoothing(slowLength, 2 / (slowLength + 1)),
      new Smoothing(signalLength, 2 / (signalLength + 1)),
    );
  }

  static restore(snapshot: Extract<IndicatorSnapshot, { type: "macd" }>): Macd {
    return new Macd(
      Smoothing.restore(snapshot.fast),
      Smoothing.restore(snapshot.slow),
      Smoothing.restore(snapshot.signal),
    );
  }

  snapshot(key: string): IndicatorSnapshot {
    return {
      key,
      type: "macd",
      fast: this.fast.snapshot(),
      slow: this.slow.snapshot(),
      signal: this.signal.snapshot(),
    };
  }

  update(value: number): readonly [number, number, number] {
    const line = this.fast.update(value) - this.slow.update(value);
    const signal = this.signal.update(line);
    return [line, signal, line - signal];
  }
}

type Instance =
  | { readonly key: string; readonly state: Sma }
  | { readonly key: string; readonly state: Smoothing }
  | { readonly key: string; readonly state: Rsi }
  | { readonly key: string; readonly state: Cross }
  | { readonly key: string; readonly state: RollingWindow }
  | { readonly key: string; readonly state: Macd };

function snapshotOf({ key, state }: Instance): IndicatorStateSnapshot {
  if (state instanceof Sma) return { key, type: "sma", sma: state.snapshot() };
  if (state instanceof Smoothing) return { key, type: "smoothing", smoothing: state.snapshot() };
  if (state instanceof RollingWindow) return { key, type: "window", window: state.snapshot() };
  return state.snapshot(key);
}

function restoreInstance(snapshot: IndicatorStateSnapshot): Instance {
  switch (snapshot.type) {
    case "sma":
      return { key: snapshot.key, state: Sma.restore(snapshot.sma) };
    case "smoothing":
      return { key: snapshot.key, state: Smoothing.restore(snapshot.smoothing) };
    case "rsi":
      return { key: snapshot.key, state: Rsi.restore(snapshot) };
    case "cross":
      return { key: snapshot.key, state: Cross.restore(snapshot) };
    case "window":
      return { key: snapshot.key, state: RollingWindow.restore(snapshot.window) };
    case "macd":
      return { key: snapshot.key, state: Macd.restore(snapshot) };
  }
}

interface SlotTable {
  readonly instances: Instance[];
  cursor: number;
}

/** 脚本自身的实例表（没有命名空间）。 */
const ROOT_SCOPE = "";

/**
 * 结构化策略编译出的脚本给每处自定义观察点开独立命名空间用的钩子（SIG-202）：不可枚举、不进指南，只由编译器生成的代码调用；
 * 手写脚本与自定义观察点代码里出现它，静态校验即拒绝。
 */
export const TA_SCOPE_HOOK = "__scope";

/**
 * 一次运行（一次回测 / 一个部署）的指标实例表。实例按调用顺序认领；自定义观察点在各自的命名空间里另起顺序（SIG-202），
 * 它里面有没有、按什么顺序调 `ta.*`，都碰不到脚本自身与别的观察点的实例。
 */
export class IndicatorSlots {
  private readonly tables = new Map<string, SlotTable>();
  private current: SlotTable;

  /** `snapshots` = 上次落盘的实例（模拟部署从快照恢复）；缺省为空表。 */
  constructor(snapshots: readonly IndicatorSnapshot[] = []) {
    this.current = this.table(ROOT_SCOPE);
    for (const { scope, ...snapshot } of snapshots) {
      this.table(scope ?? ROOT_SCOPE).instances.push(restoreInstance(snapshot));
    }
  }

  private table(scope: string): SlotTable {
    const existing = this.tables.get(scope);
    if (existing !== undefined) return existing;
    const created: SlotTable = { instances: [], cursor: 0 };
    this.tables.set(scope, created);
    return created;
  }

  /** 脚本自身的实例在前（与没有命名空间时逐字相同），各命名空间的随后、带上 `scope`。 */
  snapshot(): IndicatorSnapshot[] {
    return [...this.tables].flatMap(([scope, { instances }]) =>
      instances.map((instance) =>
        scope === ROOT_SCOPE ? snapshotOf(instance) : { ...snapshotOf(instance), scope },
      ),
    );
  }

  /** 每根 K 线求值前调用。 */
  beginBar(): void {
    for (const table of this.tables.values()) table.cursor = 0;
    this.current = this.table(ROOT_SCOPE);
  }

  /**
   * 在命名空间 `scope` 里执行 `run`：期间认领的实例都记在这个命名空间下，结束（含抛错）后回到脚本自身的表。只能从脚本自身发起，
   * 不能嵌套：自定义观察点的代码就算拿到钩子，也进不了别的观察点的命名空间。
   */
  within<T>(scope: string, run: () => T): T {
    const previous = this.current;
    if (previous !== this.tables.get(ROOT_SCOPE)) {
      throw new ScriptError("invalid_argument", "indicator scopes cannot be nested");
    }
    this.current = this.table(`scope:${scope}`);
    try {
      return run();
    } finally {
      this.current = previous;
    }
  }

  claim<T extends Instance["state"]>(key: string, create: () => T): T {
    const table = this.current;
    const index = table.cursor;
    table.cursor += 1;
    const existing = table.instances[index];
    if (existing === undefined) {
      const state = create();
      table.instances.push({ key, state } as Instance);
      return state;
    }
    if (existing.key !== key) {
      throw new ScriptError(
        "indicator_order_changed",
        `indicator call #${index + 1} was ${existing.key} on an earlier bar but ${key} now; call ta.* unconditionally and in the same order on every bar`,
      );
    }
    return existing.state as T;
  }
}

/** `ta.tr` / `ta.atr` 读的本根与前一根行情。 */
export interface TaBars {
  readonly high: Series;
  readonly low: Series;
  readonly close: Series;
}

function trueRange(bars: TaBars, handleNa: boolean): number {
  const high = bars.high.at(0);
  const low = bars.low.at(0);
  const previousClose = bars.close.at(1);
  if (Number.isNaN(previousClose)) return handleNa ? high - low : Number.NaN;
  return Math.max(high - low, Math.abs(high - previousClose), Math.abs(low - previousClose));
}

export function createTa(slots: IndicatorSlots, bars: TaBars): TaApi {
  const api = createTaMethods(slots, bars);
  const hook = (scope: unknown, run: unknown) => {
    if (typeof run !== "function") {
      throw new ScriptError("invalid_argument", "the scope body must be a function");
    }
    return slots.within(String(scope), run as () => unknown);
  };
  // 冻住：脚本不能往钩子上挂东西跨 K 线存状态（回测与逐根推进会对不上）。
  Object.defineProperty(api, TA_SCOPE_HOOK, { value: Object.freeze(hook), enumerable: false });
  return api;
}

function createTaMethods(slots: IndicatorSlots, bars: TaBars): TaApi {
  /** 窗口类指标：领一个长 `size` 的窗口，推入本根的值，按 `read` 读统计量。 */
  function windowed(
    key: string,
    size: number,
    value: number,
    read: (window: RollingWindow) => number,
  ) {
    const window = slots.claim(key, () => new RollingWindow(size));
    window.push(value);
    return read(window);
  }

  return {
    sma(source, length) {
      checkLength("sma", length);
      return slots.claim(`sma(${length})`, () => new Sma(length)).update(valueOf(source));
    },
    ema(source, length) {
      checkLength("ema", length);
      return slots
        .claim(`ema(${length})`, () => new Smoothing(length, 2 / (length + 1)))
        .update(valueOf(source));
    },
    rsi(source, length) {
      checkLength("rsi", length);
      return slots.claim(`rsi(${length})`, () => new Rsi(length)).update(valueOf(source));
    },
    crossover(a, b) {
      return slots.claim("crossover", () => new Cross("over")).update(valueOf(a), valueOf(b));
    },
    crossunder(a, b) {
      return slots.claim("crossunder", () => new Cross("under")).update(valueOf(a), valueOf(b));
    },
    highest(source, length) {
      checkLength("highest", length);
      return windowed(`highest(${length})`, length, valueOf(source), (window) => window.highest());
    },
    lowest(source, length) {
      checkLength("lowest", length);
      return windowed(`lowest(${length})`, length, valueOf(source), (window) => window.lowest());
    },
    change(source, length = 1) {
      checkLength("change", length);
      return windowed(`change(${length})`, length + 1, valueOf(source), (window) => window.span());
    },
    stdev(source, length, biased = true) {
      checkLength("stdev", length);
      checkBoolean("stdev", "biased", biased);
      return windowed(`stdev(${length},${String(biased)})`, length, valueOf(source), (window) =>
        window.stdev(biased),
      );
    },
    rma(source, length) {
      checkLength("rma", length);
      return slots
        .claim(`rma(${length})`, () => new Smoothing(length, 1 / length))
        .update(valueOf(source));
    },
    tr(handleNa = false) {
      checkBoolean("tr", "handleNa", handleNa);
      return trueRange(bars, handleNa);
    },
    atr(length) {
      checkLength("atr", length);
      return slots
        .claim(`atr(${length})`, () => new Smoothing(length, 1 / length))
        .update(trueRange(bars, true));
    },
    bb(source, length, mult) {
      checkLength("bb", length);
      checkFinite("bb", "mult", mult);
      const window = slots.claim(`bb(${length},${mult})`, () => new RollingWindow(length));
      window.push(valueOf(source));
      const middle = window.mean();
      const deviation = mult * window.stdev(true);
      return [middle, middle + deviation, middle - deviation];
    },
    macd(source, fastLength, slowLength, signalLength) {
      checkLength("macd", fastLength);
      checkLength("macd", slowLength);
      checkLength("macd", signalLength);
      return slots
        .claim(`macd(${fastLength},${slowLength},${signalLength})`, () =>
          Macd.create(fastLength, slowLength, signalLength),
        )
        .update(valueOf(source));
    },
  };
}
