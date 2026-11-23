// 策略脚本 DSL 的类型面（ADR-0225）：Pine v6 子集，TypeScript 写。本目录是**信号层**：全部用 JS number（ADR-0226 第 1 条），
// 产出只是「要不要交易、交易多少」的决定，不成为账务金额；金额进账本只经 `ledger/bridge.ts`。
//
// 首批（SIGLA-1869）：`input.*`、价格序列、`ta.sma / ema / rsi / crossover / crossunder`、`strategy.entry / close`。
// SIGLA-1873：`strategy.exit`（止损 / 止盈 / 追踪止损）、限价入场（`entry` 的 `limit`）、`strategy.cancel`。
// SIGLA-1870（DSL 2）：`state`。SIGLA-1979（DSL 3）：`ta.highest / lowest / change / stdev / rma / tr / atr / bb / macd`，
// 以及 SIGLA-2044 加的只读持仓视图 `strategy.position_size / position_avg_price`。SIG-199（DSL 6）：`strategy.adjust_exits` 与只读的 `strategy.position_entry_id`。
// SIG-205（DSL 9）：加仓 `strategy.add` 与按比例减仓 `strategy.close(id, { qty_percent })`。

import type { CandleObservation } from "./candleObservation";

/**
 * 价格序列：`close.at(0)` 是当前这根，`close.at(n)` 对应 Pine 的 `close[n]`；还没有那么多根时为 NaN（Pine 的 `na`）。
 * 最多回看 5000 根（`MAX_BARS_BACK`），再远报错。
 */
export interface Series {
  at(barsAgo: number): number;
}

/** 指标的输入：序列取当前值，number 直接当本根的值（可以是派生值，如 `(high.at(0) + low.at(0)) / 2`）。 */
export type SeriesLike = Series | number;

export interface NumericInputOptions {
  readonly minval?: number;
  readonly maxval?: number;
}

/** 参数标题的最大长度（运行时登记与保存时静态提取同口径）。 */
export const MAX_INPUT_TITLE_LENGTH = 64;

/** 参数声明（Pine `input.*`）：标题即键，运行配置的 `params[标题]` 覆盖默认值。 */
export interface InputApi {
  int(title: string, defval: number, options?: NumericInputOptions): number;
  float(title: string, defval: number, options?: NumericInputOptions): number;
  bool(title: string, defval: boolean): boolean;
}

/**
 * 指标库（Pine `ta.*`）。指标按**调用顺序**区分实例：每根 K 线脚本从头执行一遍，第 k 次 `ta.*` 调用总是同一个实例
 * ——与 Pine 一样，不要把 `ta.*` 放进只在部分 K 线执行的分支里。数据不足时返回 NaN。
 */
export interface TaApi {
  sma(source: SeriesLike, length: number): number;
  ema(source: SeriesLike, length: number): number;
  rsi(source: SeriesLike, length: number): number;
  /** 本根 a > b 且上一根 a ≤ b。 */
  crossover(a: SeriesLike, b: SeriesLike): boolean;
  /** 本根 a < b 且上一根 a ≥ b。 */
  crossunder(a: SeriesLike, b: SeriesLike): boolean;
  /** 最近 length 根（含本根）的最高值。 */
  highest(source: SeriesLike, length: number): number;
  /** 最近 length 根（含本根）的最低值。 */
  lowest(source: SeriesLike, length: number): number;
  /** 本根的值减去 length 根之前的值（length 缺省 1）。 */
  change(source: SeriesLike, length?: number): number;
  /** 最近 length 根的标准差：biased 缺省 true = 总体（÷ N），false = 样本（÷ N − 1）。 */
  stdev(source: SeriesLike, length: number, biased?: boolean): number;
  /** Wilder 平滑（rsi / atr 用的那种）：α = 1 / length，首个满窗 SMA 作种子。 */
  rma(source: SeriesLike, length: number): number;
  /** 真实波幅；没有前一根时 handleNa 为 true 取 high − low，缺省 false 为 NaN。 */
  tr(handleNa?: boolean): number;
  /** 平均真实波幅 = rma(tr(true), length)。 */
  atr(length: number): number;
  /** 布林带：中轨 = sma，上下轨 = 中轨 ± mult × 总体标准差。 */
  bb(
    source: SeriesLike,
    length: number,
    mult: number,
  ): readonly [middle: number, upper: number, lower: number];
  /** MACD：快慢 EMA 之差、它的 EMA（信号线）、两者之差（柱）。 */
  macd(
    source: SeriesLike,
    fastLength: number,
    slowLength: number,
    signalLength: number,
  ): readonly [macd: number, signal: number, histogram: number];
}

export type Direction = "long" | "short";

/**
 * 仓位大小写法（spec §3），由账本层换算：
 * - `fixed`：标的数量（如 0.01 BTC）
 * - `percent_of_equity`：名义价值 = 权益 × 百分比（Pine 原义）；杠杆只决定保证金，即购买力上限 = 权益 × 杠杆，
 *   超过 100 的百分比表示加杠杆的仓位，超出购买力的部分由账本层截掉（2026-11-01 大佬裁决）
 * - `cash`：名义价值（USDC）
 * - `risk`：止损距离内最多亏掉的权益百分比，入场前需要同 entry ID 的固定止损
 */
export type QtyType = "fixed" | "percent_of_equity" | "cash" | "risk";
export const MAX_RISK_PERCENT = 100;

export interface EntryOptions {
  readonly qty?: number;
  readonly qty_type?: QtyType;
  /** 给了即限价单：K 线价格穿过限价才按限价成交，挂到成交、被同 id 的新单替换或 `strategy.cancel` 为止。 */
  readonly limit?: number;
  /** 突破触发价；与 limit 一起给时，触发后才激活限价单。 */
  readonly stop?: number;
  /** 触发原因，写进成交记录与报告。 */
  readonly reason?: string;
}

/**
 * 离场单（Pine `strategy.exit` 子集）：挂在 `from_entry` 开出的仓位上，整仓离场；至少给 `stop` / `limit` / `trail_offset` 之一。
 * 按 K 线最高价 / 最低价触发、按触发价加滑点成交；同一根里止损与止盈都触到时先算止损（spec §3）。
 * 按 id 一直挂着，直到被同 id 替换或 `strategy.cancel`：仓位还没开时先挂着、开仓后生效；仓位平掉后暂停，同一 entry id
 * 再开仓时按原价位重新生效。同 id 再调用即更新价位。
 */
export const MAX_TAKE_PROFIT_TIERS = 10;

export interface TakeProfitTier {
  readonly limit: number;
  readonly qty_percent: number;
}

export interface ExitOptions {
  /** 止损价。 */
  readonly stop?: number;
  /** 止盈价。 */
  readonly limit?: number;
  /** 分批止盈，与整仓 limit 互斥。 */
  readonly take_profit_tiers?: readonly TakeProfitTier[];
  /**
   * 追踪止损的回撤距离（**价格单位**，不是 Pine 的 tick：HL 的 tick 随价格量级变）。多头的止损价 = 生效以来最高价 − 距离，
   * 空头 = 最低价 + 距离。
   */
  readonly trail_offset?: number;
  /** 追踪止损的启动价：价格先到这里才开始追踪；不给 = 开仓即开始。 */
  readonly trail_price?: number;
  readonly reason?: string;
}

export interface CloseOptions {
  /**
   * 平掉仓位的百分之几（DSL 9，SIG-205），(0, 100]，缺省 100 = 整仓。数量按 HL 数量精度向下取整，取整后为 0 就跳过（记
   * `size_below_lot`）；仓位上的离场单照旧管整个剩余仓位。
   */
  readonly qty_percent?: number;
  readonly reason?: string;
}

/**
 * 加仓（DSL 9，SIG-205）：同向再开一笔，持仓均价按成交量加权。只作用于收盘求值时由 `entry(id)` 开出、还开着的仓位，否则忽略；
 * 市价，下一根开盘成交。离场单不变、照旧管整个仓位。
 */
export interface AddOptions {
  /** 加多少，写法同 `strategy.entry`；必填。 */
  readonly qty: number;
  /**
   * 缺省 `percent_of_equity`（含未实现盈亏的权益）。购买力上限 = 本仓之外的可用保证金 × 杠杆（逐仓：本仓的浮盈不能拿来开新仓）。
   * `risk`：止损取这笔仓位当前生效的止损（本次求值之后、离现价最近的那个），没有就跳过（`invalid_risk_stop`）。
   */
  readonly qty_type?: QtyType;
  readonly reason?: string;
}

/**
 * 调整当前仓位的离场单（DSL 6，SIG-199）：改的是已挂在这笔仓位上的每张离场单（含本根先前 `strategy.exit` 挂上的），其余字段不变；
 * 空仓或仓位上没有离场单时什么都不做。至少给 `stop` / `limit` 之一。离场单沿用自己的触发原因（一张离场单只有一个原因，换成
 * 调整的原因会让止盈成交也挂上「移到保本」之类的说明）。
 */
export interface AdjustExitsOptions {
  /** 新止损价：只收紧（多头只上移、空头只下移）；按本根收盘价会立即触发的不动。没有止损的离场单补上这个止损。 */
  readonly stop?: number;
  /** 新止盈价：可上可下；按本根收盘价会立即触发的不动。 */
  readonly limit?: number;
}

export interface StrategyApi {
  /** 币数量：多头为正，空头为负，空仓为 0。 */
  readonly position_size: number;
  /** 当前仓位的平均开仓价，空仓为 0。 */
  readonly position_avg_price: number;
  /** 开出当前仓位的 entry id，空仓为空串（DSL 6，SIG-199）。 */
  readonly position_entry_id: string;
  /** 当前仓位已经加过几次仓（成交了的 `strategy.add`），空仓为 0（DSL 9，SIG-205）。 */
  readonly position_adds: number;
  /** 持仓为 1，空仓为 0。 */
  readonly has_position: number;
  /** 多头为 1，空头为 -1，空仓为 0。 */
  readonly position_direction: number;
  /** 距最近一次从空仓成交开仓的判断周期数。无记录为 NaN。 */
  readonly bars_since_open: number;
  /** 距最近一次完全平仓的判断周期数。无记录为 NaN。 */
  readonly bars_since_close: number;
  /** 开仓（已有同向仓位则忽略；反向仓位先平再开）。收盘求值发出，下一根开盘成交。 */
  entry(id: string, direction: Direction, options?: EntryOptions): void;
  /** 平掉由 `entry(id)` 开出的仓位（`qty_percent` 只平一部分）；没有则忽略。 */
  close(id: string, options?: CloseOptions): void;
  /** 给由 `entry(id)` 开出、还开着的仓位同向加仓；没有则忽略。 */
  add(id: string, options: AddOptions): void;
  /** 给 `from_entry` 开出的仓位挂离场单。 */
  exit(id: string, fromEntry: string, options: ExitOptions): void;
  /** 改当前仓位上全部离场单的止损 / 止盈价（落成同 id 的 `exit` 意图）。 */
  adjust_exits(options: AdjustExitsOptions): void;
  /** 撤掉还没成交的限价入场单或离场单（按 id）；没有则忽略。 */
  cancel(id: string): void;
  /** 在本根收盘记一个通知事件。ID 留在回测和部署事件里。 */
  notify(id: string): void;
}

/**
 * 脚本自己的状态（Pine `var` 的替代）：跨 K 线保留的普通对象，脚本改它的属性（不能整个换掉）。每根收盘求值之后按 JSON
 * 序列化存下、下一根拿到反序列化的副本——和模拟部署逐根落盘的语义一致，所以只保留 JSON 能表示的值（`NaN` / `Infinity`
 * 变成 null，函数和 `undefined` 丢掉）；序列化后不超过 64 KB（UTF-8），否则这根求值出错。
 */
export type ScriptState = Record<string, unknown>;

/** 脚本可见的全部全局名（平台注入；标的、周期、杠杆、初始资金由运行配置决定，脚本改不了）。 */
export interface StrategyDsl {
  readonly input: InputApi;
  readonly ta: TaApi;
  readonly strategy: StrategyApi;
  readonly open: Series;
  readonly high: Series;
  readonly low: Series;
  readonly close: Series;
  readonly volume: Series;
  readonly state: ScriptState;
  readonly candle: CandleObservation;
}

/** DSL 全局名的固定顺序：转译产物包成 `function (…这些名字) { 脚本 }` 时按它排参。 */
export const DSL_GLOBALS = [
  "input",
  "ta",
  "strategy",
  "open",
  "high",
  "low",
  "close",
  "volume",
  "state",
  "candle",
] as const;

/** 可执行的脚本：每根已收盘 K 线调用一次。 */
export type CompiledScript = (dsl: StrategyDsl) => void;

export type ParamDeclaration =
  | {
      readonly kind: "int" | "float";
      readonly title: string;
      readonly defval: number;
      readonly minval?: number;
      readonly maxval?: number;
    }
  | { readonly kind: "bool"; readonly title: string; readonly defval: boolean };

/** 某根 K 线收盘求值发出的下单意图（信号层产物，账本层负责换算与成交）。 */
export type OrderIntent =
  | {
      readonly kind: "entry";
      readonly id: string;
      readonly direction: Direction;
      /** 已落成具体值：没写 `qty` 时为 `percent_of_equity` 的 100。 */
      readonly qty: number;
      readonly qtyType: QtyType;
      /** 限价；没有限价且没有突破触发价才是下一根开盘成交的市价单。 */
      readonly limit: number | null;
      /** 风险定仓在收盘冻结的价格与止损距离。缺省表示没有有效的同根止损。 */
      readonly riskBasis?: { readonly price: string; readonly distance: string };
      /** 突破触发价；旧快照缺省，stop-limit 激活后清空。 */
      readonly stop?: number | null;
      readonly reason: string | null;
    }
  | {
      readonly kind: "close";
      readonly id: string;
      readonly reason: string | null;
      /** 只平百分之几（SIG-205）；缺省 = 整仓。 */
      readonly qtyPercent?: number;
    }
  | {
      /** 加仓（SIG-205）：收盘求值时这笔仓位的方向；成交时仓位已不是它（被平掉、反手）就忽略。 */
      readonly kind: "add";
      readonly id: string;
      readonly direction: Direction;
      readonly qty: number;
      readonly qtyType: QtyType;
      /** 风险定仓在收盘冻结的价格与止损距离（止损取这笔仓位当前生效的止损）。缺省表示没有有效止损。 */
      readonly riskBasis?: { readonly price: string; readonly distance: string };
      readonly reason: string | null;
    }
  | {
      readonly kind: "exit";
      readonly id: string;
      readonly fromEntry: string;
      readonly stop: number | null;
      readonly limit: number | null;
      readonly takeProfitTiers?: readonly TakeProfitTier[];
      readonly trailOffset: number | null;
      readonly trailPrice: number | null;
      readonly reason: string | null;
      /**
       * `strategy.adjust_exits` 改出来的声明（SIG-199）：这笔仓位平掉就作废，同 entry 重开要重新 `strategy.exit`。回测 / 模拟与
       * 实盘（平仓即作废全部声明）一致；普通 `strategy.exit` 的声明不带它，平仓后照旧暂停、同 entry 重开时按原价位重新生效。
       */
      readonly adjusted?: true;
    }
  | { readonly kind: "cancel"; readonly id: string };

export type StrategyIntent = OrderIntent | { readonly kind: "notify"; readonly id: string };

export type EntryIntent = Extract<OrderIntent, { kind: "entry" }>;
export type CloseIntent = Extract<OrderIntent, { kind: "close" }>;
export type AddIntent = Extract<OrderIntent, { kind: "add" }>;
export type ExitIntent = Extract<OrderIntent, { kind: "exit" }>;

/** 收盘发出的同 ID 反向开仓；后续同 ID 撤单优先。 */
export function sameEntryReversal(
  intents: readonly StrategyIntent[],
  position: { readonly entryId?: string; readonly direction: Direction } | null | undefined,
): EntryIntent | undefined {
  if (position?.entryId === undefined) return undefined;
  const order = intents.findLast(
    (intent) =>
      (intent.kind === "entry" || intent.kind === "cancel") && intent.id === position.entryId,
  );
  return order?.kind === "entry" && order.direction !== position.direction ? order : undefined;
}

/** 同 ID 反手时，分档调整只影响求值那笔旧仓。 */
export function adjustsReversedTieredExit(
  intent: StrategyIntent,
  reversingEntryId?: string,
): boolean {
  return (
    intent.kind === "exit" &&
    intent.adjusted === true &&
    intent.takeProfitTiers !== undefined &&
    intent.fromEntry === reversingEntryId
  );
}

/** 同一次求值内，按离场单 ID 取替换和撤单后的声明。 */
export function evaluatedExitDeclarations(
  intents: readonly StrategyIntent[],
  reversingEntryId?: string,
): Map<string, ExitIntent> {
  const exits = new Map<string, ExitIntent>();
  for (const intent of intents) {
    if (intent.kind === "exit" && !adjustsReversedTieredExit(intent, reversingEntryId)) {
      exits.delete(intent.id);
      exits.set(intent.id, intent);
    }
    if (intent.kind === "cancel") exits.delete(intent.id);
  }
  return exits;
}

/** 收盘发出、下一根开盘成交的市价单（加仓 `strategy.add` 也是，SIG-205）。 */
export type MarketIntent = CloseIntent | EntryIntent | AddIntent;

export function isMarketIntent(intent: OrderIntent): intent is MarketIntent {
  return (
    intent.kind === "close" ||
    intent.kind === "add" ||
    (intent.kind === "entry" && intent.limit === null && intent.stop == null)
  );
}
