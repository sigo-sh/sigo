import BigNumber from "bignumber.js";

import type { ArchiveCandle } from "../value-objects/marketData";
import type { ParamValues } from "../value-objects/runConfig";
import { TIMEFRAME_MS } from "../value-objects/timeframe";
import {
  DSL_VERSION,
  SCALING_DSL_VERSION,
  TIERED_TAKE_PROFIT_DSL_VERSION,
} from "../value-objects/versions";
import { adjustedExits } from "./adjustExits";
import { isUtcCandleField, type CandleRead } from "./candleObservation";
import {
  MAX_INPUT_TITLE_LENGTH,
  MAX_RISK_PERCENT,
  MAX_TAKE_PROFIT_TIERS,
  type CompiledScript,
  type Direction,
  type ExitIntent,
  type InputApi,
  type NumericInputOptions,
  type ParamDeclaration,
  type QtyType,
  type Series,
  type StrategyApi,
  type StrategyDsl,
  type StrategyIntent,
  type TakeProfitTier,
} from "./dsl";
import { ScriptError, type SourceLocation } from "./scriptError";
import { ScriptStateCarrier } from "./scriptState";
import { createTa, IndicatorSlots, type IndicatorSnapshot } from "./ta";

// 信号层运行时：把 K 线降成 number 序列、按根执行脚本、收集下单意图。纯计算，不碰时间、随机数、网络与存储。

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

const MAX_ORDER_ID_LENGTH = 64;
const MAX_REASON_LENGTH = 200;
const QTY_TYPES: readonly QtyType[] = ["fixed", "percent_of_equity", "cash", "risk"];
const DEFAULT_PERCENT_OF_EQUITY = 100;

/** 信号层看到的一根 K 线（number）。 */
export interface SignalBar {
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume: number;
}

/** 账本层的十进制字符串 → 信号层 number（只降精度给指标与条件用，不回流账本）。 */
export function toSignalBar(candle: ArchiveCandle): SignalBar {
  return {
    open: Number(candle.open),
    high: Number(candle.high),
    low: Number(candle.low),
    close: Number(candle.close),
    volume: Number(candle.volume),
  };
}

/**
 * `close.at(n)` 最多回看多少根（与 `ta.*` 的长度上限一致）。模拟部署两根之间只带这么多历史（SIGLA-1877），回测同一口径，
 * 两边逐根推进的结果才能一致。
 */
export const MAX_BARS_BACK = 5000;

const SERIES_NAMES = ["open", "high", "low", "close", "volume"] as const;
type SeriesName = (typeof SERIES_NAMES)[number];

/** 已推入的 K 线（按列存），`at(0)` 是最新一根。回测里一直追加；落盘只存最近 MAX_BARS_BACK + 1 根。 */
class BarHistory {
  private readonly columns: Record<SeriesName, number[]>;

  constructor(rows: readonly (readonly number[])[] = []) {
    this.columns = {
      open: rows.map((row) => row[0] ?? Number.NaN),
      high: rows.map((row) => row[1] ?? Number.NaN),
      low: rows.map((row) => row[2] ?? Number.NaN),
      close: rows.map((row) => row[3] ?? Number.NaN),
      volume: rows.map((row) => row[4] ?? Number.NaN),
    };
  }

  push(bar: SignalBar): void {
    for (const name of SERIES_NAMES) this.columns[name].push(bar[name]);
  }

  series(name: SeriesName): Series {
    const values = this.columns[name];
    return {
      at(barsAgo) {
        if (!Number.isInteger(barsAgo) || barsAgo < 0 || barsAgo > MAX_BARS_BACK) {
          throw new ScriptError(
            "invalid_argument",
            `${name}.at: barsAgo must be an integer between 0 and ${MAX_BARS_BACK}, got ${String(barsAgo)}`,
          );
        }
        return values[values.length - 1 - barsAgo] ?? Number.NaN;
      },
    };
  }

  /** 最近 MAX_BARS_BACK + 1 根，每根 `[open, high, low, close, volume]`。 */
  snapshot(): number[][] {
    const { open, high, low, close, volume } = this.columns;
    const rows: number[][] = [];
    for (
      let index = Math.max(0, close.length - (MAX_BARS_BACK + 1));
      index < close.length;
      index++
    ) {
      const row = [open[index], high[index], low[index], close[index], volume[index]];
      rows.push(row.map((value) => value ?? Number.NaN));
    }
    return rows;
  }
}

function checkTitle(title: unknown): string {
  if (typeof title !== "string" || title.length === 0 || title.length > MAX_INPUT_TITLE_LENGTH) {
    throw new ScriptError(
      "invalid_argument",
      `input title must be a non-empty string of at most ${MAX_INPUT_TITLE_LENGTH} characters`,
    );
  }
  return title;
}

/** 参数表：首根求值时登记声明，之后每根按标题返回同一个值。 */
class InputRegistry {
  readonly declarations: ParamDeclaration[] = [];
  private readonly values = new Map<string, number | boolean>();
  private readonly params: ParamValues;

  constructor(params: ParamValues) {
    this.params = params;
  }

  numeric(kind: "int" | "float", title: unknown, defval: unknown, options?: NumericInputOptions) {
    const key = checkTitle(title);
    const known = this.values.get(key);
    if (known !== undefined) return this.reuse(key, kind, known) as number;
    const isValid = (value: unknown): value is number =>
      typeof value === "number" &&
      Number.isFinite(value) &&
      (kind === "float" || Number.isInteger(value));
    if (!isValid(defval)) {
      throw new ScriptError(
        "invalid_argument",
        `input.${kind}("${key}"): default must be ${kind === "int" ? "an integer" : "a finite number"}`,
      );
    }
    const supplied = this.params[key];
    const value = supplied ?? defval;
    if (!isValid(value)) {
      throw new ScriptError(
        "invalid_param",
        `param "${key}" must be ${kind === "int" ? "an integer" : "a finite number"}`,
      );
    }
    const { minval, maxval } = options ?? {};
    if ((minval !== undefined && value < minval) || (maxval !== undefined && value > maxval)) {
      throw new ScriptError(
        "invalid_param",
        `param "${key}" = ${value} is outside [${minval ?? "-∞"}, ${maxval ?? "∞"}]`,
      );
    }
    this.declarations.push({
      kind,
      title: key,
      defval,
      ...(minval === undefined ? {} : { minval }),
      ...(maxval === undefined ? {} : { maxval }),
    });
    this.values.set(key, value);
    return value;
  }

  bool(title: unknown, defval: unknown): boolean {
    const key = checkTitle(title);
    const known = this.values.get(key);
    if (known !== undefined) return this.reuse(key, "bool", known) as boolean;
    if (typeof defval !== "boolean") {
      throw new ScriptError("invalid_argument", `input.bool("${key}"): default must be a boolean`);
    }
    const value = this.params[key] ?? defval;
    if (typeof value !== "boolean") {
      throw new ScriptError("invalid_param", `param "${key}" must be a boolean`);
    }
    this.declarations.push({ kind: "bool", title: key, defval });
    this.values.set(key, value);
    return value;
  }

  resolvedValues(): Record<string, number | boolean> {
    return Object.fromEntries(this.values);
  }

  /** 运行配置里出现了脚本没声明的参数（多半是拼错了标题）。 */
  assertNoUnknownParams(): void {
    const unknown = Object.keys(this.params).filter((key) => !this.values.has(key));
    if (unknown.length > 0) {
      throw new ScriptError(
        "invalid_param",
        `unknown params: ${unknown.map((key) => `"${key}"`).join(", ")}; the script declares ${
          this.declarations.map((item) => `"${item.title}"`).join(", ") || "no inputs"
        }`,
      );
    }
  }

  private reuse(key: string, kind: ParamDeclaration["kind"], value: number | boolean) {
    const declared = this.declarations.find((item) => item.title === key);
    if (declared !== undefined && declared.kind !== kind) {
      throw new ScriptError(
        "invalid_argument",
        `input "${key}" is declared as ${declared.kind} and ${kind}`,
      );
    }
    return value;
  }
}

function checkOrderId(id: unknown, call: string): string {
  if (typeof id !== "string" || id.length === 0 || id.length > MAX_ORDER_ID_LENGTH) {
    throw new ScriptError(
      "invalid_order",
      `${call}: id must be a non-empty string of at most ${MAX_ORDER_ID_LENGTH} characters`,
    );
  }
  return id;
}

function checkReason(reason: unknown, call: string): string | null {
  if (reason === undefined) return null;
  if (typeof reason !== "string" || reason.length > MAX_REASON_LENGTH) {
    throw new ScriptError(
      "invalid_order",
      `${call}: reason must be a string of at most ${MAX_REASON_LENGTH} characters`,
    );
  }
  return reason;
}

function isQtyType(value: unknown): value is QtyType {
  return QTY_TYPES.some((qtyType) => qtyType === value);
}

function checkQtyType(qtyType: unknown, call: string): QtyType {
  const value = qtyType ?? "percent_of_equity";
  if (!isQtyType(value)) {
    throw new ScriptError(
      "invalid_order",
      `${call}: qty_type must be one of ${QTY_TYPES.join(", ")}`,
    );
  }
  return value;
}

function checkQty(qty: unknown, qtyType: QtyType, call: string): number {
  if (typeof qty !== "number" || !Number.isFinite(qty) || qty <= 0) {
    throw new ScriptError("invalid_order", `${call}: qty must be a positive number`);
  }
  if (qtyType === "risk" && qty > MAX_RISK_PERCENT) {
    throw new ScriptError("invalid_order", `${call}: risk qty must be at most ${MAX_RISK_PERCENT}`);
  }
  return qty;
}

/** 可选的正价（或距离）：没给 = null；给了必须是有限正数。 */
function optionalPositive(value: unknown, name: string, call: string): number | null {
  if (value === undefined) return null;
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new ScriptError("invalid_order", `${call}: ${name} must be a positive number`);
  }
  return value;
}

/** 账本给脚本的只读视图；降精度仅供信号判断，禁止回流金融计算。 */
export interface SignalLedgerView {
  readonly position: {
    readonly direction: Direction;
    readonly size: string;
    readonly entryPrice: string;
    /** 开出这笔仓位的 entry id（`strategy.adjust_exits` 认离场单用，SIG-199）。 */
    readonly entryId?: string;
    /** 这笔仓位成交过几次加仓（SIG-205）；不给 = 0。 */
    readonly adds?: number;
  } | null;
  readonly equity: string;
  /** 挂在当前仓位上的离场单（SIG-199）；不给 = 没有。 */
  readonly exits?: readonly ExitIntent[];
  readonly lastOpenTime?: number | null;
  readonly lastCloseTime?: number | null;
}

function checkTakeProfitTiers(raw: unknown, call: string): readonly TakeProfitTier[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_TAKE_PROFIT_TIERS)
    throw new ScriptError(
      "invalid_order",
      `${call}: give 1–${MAX_TAKE_PROFIT_TIERS} take profit tiers`,
    );
  const tiers = Array.from(raw, (tier: unknown) => {
    if (typeof tier !== "object" || tier === null || !("limit" in tier) || !("qty_percent" in tier))
      throw new ScriptError("invalid_order", `${call}: each tier needs limit and qty_percent`);
    const limit = optionalPositive(tier.limit, "take_profit_tiers.limit", call);
    const percent = optionalPositive(tier.qty_percent, "take_profit_tiers.qty_percent", call);
    if (limit === null || percent === null)
      throw new ScriptError("invalid_order", `${call}: each tier needs limit and qty_percent`);
    return { limit, qty_percent: percent };
  });
  if (BigNumber.sum(...tiers.map((tier) => tier.qty_percent)).gt(100))
    throw new ScriptError("invalid_order", `${call}: take profit tiers exceed 100% in total`);
  return tiers;
}

function createStrategyApi(
  emit: (intent: StrategyIntent) => void,
  view: () => SignalLedgerView | undefined,
  evaluation: () => { readonly emitted: readonly StrategyIntent[]; readonly close: number },
  barsSince: (time: number | null | undefined) => number,
  /** 数量相关的新增选项仅对保存时支持相应语义的版本生效。 */
  dslVersion: number,
): StrategyApi {
  return {
    get position_size() {
      const position = view()?.position;
      return position == null
        ? 0
        : Number(position.size) * (position.direction === "long" ? 1 : -1);
    },
    get position_avg_price() {
      return Number(view()?.position?.entryPrice ?? 0);
    },
    get position_entry_id() {
      return view()?.position?.entryId ?? "";
    },
    get position_adds() {
      return view()?.position?.adds ?? 0;
    },
    get has_position() {
      return view()?.position == null ? 0 : 1;
    },
    get position_direction() {
      const position = view()?.position;
      return position == null ? 0 : position.direction === "long" ? 1 : -1;
    },
    get bars_since_open() {
      return barsSince(view()?.lastOpenTime);
    },
    get bars_since_close() {
      return barsSince(view()?.lastCloseTime);
    },
    entry(id, direction, options) {
      const orderId = checkOrderId(id, "strategy.entry");
      if (direction !== "long" && direction !== "short") {
        throw new ScriptError(
          "invalid_order",
          `strategy.entry("${orderId}"): direction must be "long" or "short"`,
        );
      }
      const qtyType = checkQtyType(options?.qty_type, `strategy.entry("${orderId}")`);
      const qty = checkQty(
        options?.qty ?? (qtyType === "percent_of_equity" ? DEFAULT_PERCENT_OF_EQUITY : undefined),
        qtyType,
        `strategy.entry("${orderId}")`,
      );
      const stop = optionalPositive(options?.stop, "stop", `strategy.entry("${orderId}")`);
      emit({
        kind: "entry",
        id: orderId,
        direction: direction satisfies Direction,
        qty,
        qtyType,
        limit: optionalPositive(options?.limit, "limit", `strategy.entry("${orderId}")`),
        ...(stop === null ? {} : { stop }),
        reason: checkReason(options?.reason, `strategy.entry("${orderId}")`),
      });
    },
    close(id, options) {
      const orderId = checkOrderId(id, "strategy.close");
      const call = `strategy.close("${orderId}")`;
      const qtyPercent = dslVersion >= SCALING_DSL_VERSION ? options?.qty_percent : undefined;
      if (
        qtyPercent !== undefined &&
        (typeof qtyPercent !== "number" ||
          !Number.isFinite(qtyPercent) ||
          qtyPercent <= 0 ||
          qtyPercent > 100)
      ) {
        throw new ScriptError(
          "invalid_order",
          `${call}: qty_percent must be greater than 0 and at most 100`,
        );
      }
      emit({
        kind: "close",
        id: orderId,
        reason: checkReason(options?.reason, call),
        // 缺省 / 100 = 整仓，意图与 DSL 9 之前逐字相同
        ...(qtyPercent === undefined || qtyPercent === 100 ? {} : { qtyPercent }),
      });
    },
    add(id, options) {
      const orderId = checkOrderId(id, "strategy.add");
      const call = `strategy.add("${orderId}")`;
      const qtyType = checkQtyType(options?.qty_type, call);
      const qty = checkQty(options?.qty, qtyType, call);
      const reason = checkReason(options?.reason, call);
      // 只加在收盘时由这张 entry 开出、还开着的仓位上（同 adjust_exits，按账本视图认）
      const position = view()?.position;
      if (position?.entryId !== orderId) return;
      emit({ kind: "add", id: orderId, direction: position.direction, qty, qtyType, reason });
    },
    exit(id, fromEntry, options) {
      const orderId = checkOrderId(id, "strategy.exit");
      const call = `strategy.exit("${orderId}")`;
      const entryId = checkOrderId(fromEntry, `${call} from_entry`);
      const stop = optionalPositive(options?.stop, "stop", call);
      const limit = optionalPositive(options?.limit, "limit", call);
      const trailOffset = optionalPositive(options?.trail_offset, "trail_offset", call);
      const trailPrice = optionalPositive(options?.trail_price, "trail_price", call);
      const tiers =
        dslVersion >= TIERED_TAKE_PROFIT_DSL_VERSION
          ? checkTakeProfitTiers(options?.take_profit_tiers, call)
          : undefined;
      if (tiers !== undefined && limit !== null)
        throw new ScriptError("invalid_order", `${call}: choose limit or take_profit_tiers`);
      if (stop === null && limit === null && trailOffset === null && tiers === undefined) {
        throw new ScriptError(
          "invalid_order",
          `${call}: give at least one of stop, limit, take_profit_tiers or trail_offset`,
        );
      }
      if (trailPrice !== null && trailOffset === null) {
        throw new ScriptError("invalid_order", `${call}: trail_price needs trail_offset`);
      }
      emit({
        kind: "exit",
        id: orderId,
        fromEntry: entryId,
        stop,
        limit,
        trailOffset,
        ...(tiers === undefined ? {} : { takeProfitTiers: tiers }),
        trailPrice,
        reason: checkReason(options?.reason, call),
      });
    },
    cancel(id) {
      emit({ kind: "cancel", id: checkOrderId(id, "strategy.cancel") });
    },
    notify(id) {
      emit({ kind: "notify", id: checkOrderId(id, "strategy.notify") });
    },
    adjust_exits(options) {
      const call = "strategy.adjust_exits";
      const stop = optionalPositive(options?.stop, "stop", call);
      const limit = optionalPositive(options?.limit, "limit", call);
      if (stop === null && limit === null) {
        throw new ScriptError("invalid_order", `${call}: give at least one of stop or limit`);
      }
      const ledger = view();
      const position = ledger?.position;
      const { emitted, close } = evaluation();
      const intents = adjustedExits(
        { stop, limit },
        {
          position:
            position?.entryId === undefined
              ? null
              : { direction: position.direction, entryId: position.entryId },
          exits: ledger?.exits ?? [],
          emitted,
          close,
        },
      );
      for (const intent of intents) emit(intent);
    },
  };
}

/**
 * 平台注入的对象一律冻结（连同它们的方法）：脚本只能调用、不能往上挂东西——否则能在一次运行里绕过 `state` 的 64 KB 与
 * JSON 往返（SIGLA-1870）。只冻对象本身：指标状态在 `IndicatorSlots` 里，不受影响。
 */
function freezeApi<T extends object>(api: T): T {
  for (const value of Object.values(api)) {
    if (typeof value === "function") Object.freeze(value);
  }
  return Object.freeze(api);
}

/** 把源码位置换算交给外壳（只有它知道产物以什么文件名加载）；没给钩子（测试里直接写的脚本）就没有位置。 */
export type LocateError = (error: unknown) => SourceLocation | null;

function invoke(script: CompiledScript, dsl: StrategyDsl, locate: LocateError): void {
  try {
    script(dsl);
  } catch (error) {
    const location = locate(error);
    if (error instanceof ScriptError) {
      throw new ScriptError(error.code, error.message, location ?? error.location);
    }
    const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    throw new ScriptError("runtime_error", message, location);
  }
}

/**
 * 信号层落盘的状态（模拟部署两根之间存进引擎快照，SIGLA-1877）：最近的 K 线、指标实例、脚本 `state`。参数表不存——
 * 同一脚本同一配置，恢复后第一次求值重新登记出同样的声明与取值。
 */
export interface SignalSnapshot {
  /** 最近 MAX_BARS_BACK + 1 根，每根 `[open, high, low, close, volume]`。 */
  readonly bars: readonly (readonly number[])[];
  readonly indicators: readonly IndicatorSnapshot[];
  /** 脚本 `state` 的 JSON 文本。 */
  readonly state: string;
}

export interface SignalRuntime {
  /** 推入下一根已收盘 K 线并对它求值，返回本根发出的下单和通知意图。 */
  evaluate(bar: SignalBar, ledger?: SignalLedgerView, closedAt?: number): readonly StrategyIntent[];
  /** 推入下一根 K 线但不求值（这根的求值作废，指标与 `state` 停在上一根）。 */
  skip(bar: SignalBar): void;
  snapshot(): SignalSnapshot;
  readonly declarations: readonly ParamDeclaration[];
  /** 本次运行实际用到的参数取值（配置覆盖 + 默认值），按声明顺序。 */
  readonly values: Readonly<Record<string, number | boolean>>;
}

export function createSignalRuntime(
  script: CompiledScript,
  params: ParamValues,
  locate: LocateError = () => null,
  restored: SignalSnapshot | null = null,
  readCandle?: (closedAt: number, read: CandleRead) => number,
  intervalMs?: number,
  /** 脚本保存时的 DSL 版本：按它决定版本相关的语义（SIG-205 的 `qty_percent`）；不给 = 当前版本。 */
  dslVersion: number = DSL_VERSION,
): SignalRuntime {
  const history = new BarHistory(restored?.bars);
  const slots = new IndicatorSlots(restored?.indicators);
  const inputs = new InputRegistry(params);
  let intents: StrategyIntent[] = [];
  let evaluated = false;
  let ledger: SignalLedgerView | undefined;
  let closedAt = 0;
  const strategy = createStrategyApi(
    (intent) => intents.push(intent),
    () => ledger,
    () => ({ emitted: intents, close: close.at(0) }),
    (time) => {
      if (time == null || intervalMs === undefined || time >= closedAt) return Number.NaN;
      const barOpen = closedAt - intervalMs;
      return (barOpen - Math.floor(time / intervalMs) * intervalMs) / intervalMs;
    },
    dslVersion,
  );
  const input: InputApi = {
    int: (title, defval, options) => inputs.numeric("int", title, defval, options),
    float: (title, defval, options) => inputs.numeric("float", title, defval, options),
    bool: (title, defval) => inputs.bool(title, defval),
  };
  const state = new ScriptStateCarrier(restored?.state);
  const high = history.series("high");
  const low = history.series("low");
  const close = history.series("close");
  const dsl: Mutable<StrategyDsl> = {
    input: freezeApi(input),
    ta: freezeApi(createTa(slots, { high, low, close })),
    strategy: freezeApi(strategy),
    open: freezeApi(history.series("open")),
    high: freezeApi(high),
    low: freezeApi(low),
    close: freezeApi(close),
    volume: freezeApi(history.series("volume")),
    state: {},
    candle: Object.freeze((...read: CandleRead) => {
      const [field] = read;
      if (!isUtcCandleField(field)) return readCandle?.(closedAt, read) ?? Number.NaN;
      if (intervalMs === undefined) return Number.NaN;
      const openTime = closedAt - intervalMs;
      // UTC Unix epoch 是星期四。沙箱禁用 Date，分量只依赖平台给定的开盘时间。
      if (field === "utcHour") return ((Math.floor(openTime / TIMEFRAME_MS["1h"]) % 24) + 24) % 24;
      if (field === "utcMinute")
        return ((Math.floor(openTime / TIMEFRAME_MS["1m"]) % 60) + 60) % 60;
      return (((Math.floor(openTime / TIMEFRAME_MS["1d"]) + 4) % 7) + 7) % 7;
    }),
  };
  return {
    get declarations() {
      return inputs.declarations;
    },
    get values() {
      return inputs.resolvedValues();
    },
    evaluate(bar, view, time = 0) {
      ledger = view;
      closedAt = time;
      history.push(bar);
      slots.beginBar();
      intents = [];
      dsl.state = state.checkout();
      invoke(script, dsl, locate);
      state.commit(dsl.state);
      if (!evaluated) inputs.assertNoUnknownParams();
      evaluated = true;
      return intents;
    },
    skip(bar) {
      history.push(bar);
    },
    snapshot() {
      return { bars: history.snapshot(), indicators: slots.snapshot(), state: state.serialized };
    },
  };
}
