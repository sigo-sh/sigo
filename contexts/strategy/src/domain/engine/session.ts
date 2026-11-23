import BigNumber from "bignumber.js";

import { safeBN } from "@sigla/shared-kernel/server";

import type { EquityPoint } from "../calculators/backtestSummary";
import { bindRiskEntries } from "../calculators/riskEntrySize";
import { SimulatedAccount, type LedgerCosts } from "../ledger/account";
import { toLedgerBar } from "../ledger/ledgerBar";
import type { LedgerSnapshot } from "../ledger/ledgerSnapshot";
import type { ClosedTrade, Fill, SkippedOrder } from "../ledger/records";
import type { LiveState } from "../live/state";
import {
  readObservedCandle,
  type CandleColumns,
  type CandleRead,
} from "../signal/candleObservation";
import {
  isMarketIntent,
  sameEntryReversal,
  type CompiledScript,
  type MarketIntent,
  type OrderIntent,
  type ParamDeclaration,
  type StrategyIntent,
} from "../signal/dsl";
import { ruleNotifications, type RuleNotification } from "../signal/ruleNotifications";
import {
  createSignalRuntime,
  toSignalBar,
  type LocateError,
  type SignalLedgerView,
  type SignalRuntime,
  type SignalSnapshot,
} from "../signal/runtime";
import { ScriptError } from "../signal/scriptError";
import type { ArchiveCandle, FundingRate, MarketSpec } from "../value-objects/marketData";
import type { RunConfig } from "../value-objects/runConfig";
import { TIMEFRAME_MS } from "../value-objects/timeframe";
import type { BacktestError } from "./backtest";

// 引擎会话（spec §3，SIGLA-1877）：回测与模拟运行共用的逐根推进。一次性回测 = 从初始状态把「推进一步」折叠 N 次；模拟部署
// 每根收盘推进一步，两根之间把状态存成快照（纯数据、可 JSON 往返），下一根从快照还原接着推。同样的输入，两种走法逐字相同。
//
// 每根 K 线依次：开盘市价单成交 → 本根时段内的整点资金费（按开盘后的仓位、开盘价；盘中整点的收入挂起）→ 盘中强平 /
// 离场单 / 限价单 → 挂起的资金费收入入账（仓位没变才入）→ 收盘求值。

export interface EngineSetup {
  readonly script: CompiledScript;
  /** 脚本出错时换算源码位置（沙箱外壳提供，`domain/script/compiledScript.ts`）；不给 = 不定位。 */
  readonly locateError?: LocateError;
  /** 模拟部署用部署自己的初始资金（覆盖进 `initialCapital`）。 */
  readonly config: RunConfig;
  readonly market: MarketSpec;
  readonly candleColumns?: CandleColumns;
  /** 版本保存时的 DSL 版本（SIG-205：`qty_percent` 只对新版本生效）；不给 = 当前版本。 */
  readonly dslVersion?: number;
}

function candleReader(setup: EngineSetup) {
  const { candleColumns, config } = setup;
  return candleColumns === undefined
    ? undefined
    : (closedAt: number, read: CandleRead) =>
        readObservedCandle(candleColumns, config, closedAt, read);
}

/** 两根 K 线之间的全部状态。`v` 是快照格式版本：格式改了要能读旧的（运行中的部署跟着引擎升级，spec §7）。 */
export interface EngineSnapshot {
  readonly v: 1;
  readonly signal: SignalSnapshot;
  readonly ledger: LedgerSnapshot;
  /** 上一根收盘发出、下一根开盘成交的市价单。 */
  readonly pending: readonly MarketIntent[];
  /** 买入持有的基准：第一根交易的 K 线的开盘价；还在预热 = null。 */
  readonly buyAndHoldOpen: string | null;
  /** 模拟分批止盈保存的位置；收盘只走此后未处理的分钟。 */
  readonly intrabarThrough?: number;
  /** 仅实盘使用；旧回测 / 模拟快照不写此字段。 */
  readonly live?: LiveState;
}

/** 一根 K 线的产出。预热的 K 线不交易，没有成交也没有权益点。 */
export interface BarEvents {
  readonly fills: readonly Fill[];
  readonly trades: readonly ClosedTrade[];
  readonly skippedOrders: readonly SkippedOrder[];
  readonly notifications?: readonly RuleNotification[];
  readonly equity: EquityPoint | null;
}

const NO_EVENTS: BarEvents = { fills: [], trades: [], skippedOrders: [], equity: null };

const HOUR_MS = TIMEFRAME_MS["1h"];

/** 整点资金费按所属整点索引（HL 结算时刻比整点晚几毫秒）。 */
export type FundingByHour = ReadonlyMap<number, BigNumber>;

export function fundingByHour(funding: readonly FundingRate[]): FundingByHour {
  return new Map(funding.map((row) => [row.time - (row.time % HOUR_MS), safeBN(row.rate)]));
}

/** `(start, start + span)` 内的整点（开盘那个整点另算）。 */
function hoursInside(start: number, span: number): number[] {
  const hours: number[] = [];
  for (let hour = start - (start % HOUR_MS) + HOUR_MS; hour < start + span; hour += HOUR_MS) {
    hours.push(hour);
  }
  return hours;
}

export function ledgerCosts(config: RunConfig): LedgerCosts {
  return {
    slippage: new BigNumber(config.costs.slippageBps).div(10_000),
    hlFeeRate: safeBN(config.costs.hlFeeRate),
    leverage: new BigNumber(config.leverage),
  };
}

/** 买入持有在某价的权益：初始资金 1 倍买在基准开盘价；还没开始交易（没有基准）= 初始资金。 */
function buyAndHoldAt(initialCapital: BigNumber, base: BigNumber | null, price: BigNumber): string {
  return base === null ? initialCapital.toFixed() : initialCapital.times(price).div(base).toFixed();
}

/** 脚本出错 → 引擎错误（带出错那根与源码位置）。 */
export function scriptFailure(error: ScriptError, barTime: number): BacktestError {
  return { code: error.code, message: error.message, barTime, location: error.location };
}

export class EngineSession {
  private readonly account: SimulatedAccount;
  private readonly runtime: SignalRuntime;
  private readonly initialCapital: BigNumber;
  private readonly intervalMs: number;
  private readonly szDecimals: number;
  private pending: MarketIntent[];
  private buyAndHoldOpen: BigNumber | null;
  private readonly intrabarThrough: number | undefined;

  /** `snapshot` = 上一根之后的状态；null = 从头开始（初始资金、空仓、指标未预热）。 */
  constructor(setup: EngineSetup, snapshot: EngineSnapshot | null) {
    const { config, market } = setup;
    this.initialCapital = safeBN(config.initialCapital);
    this.intervalMs = TIMEFRAME_MS[config.interval];
    this.szDecimals = market.szDecimals;
    this.account =
      snapshot === null
        ? new SimulatedAccount(this.initialCapital, market, ledgerCosts(config))
        : SimulatedAccount.restore(snapshot.ledger, market, ledgerCosts(config));
    this.runtime = createSignalRuntime(
      setup.script,
      config.params,
      setup.locateError,
      snapshot?.signal ?? null,
      candleReader(setup),
      this.intervalMs,
      setup.dslVersion,
    );
    this.pending = [...(snapshot?.pending ?? [])];
    this.intrabarThrough = snapshot?.intrabarThrough;
    this.buyAndHoldOpen = snapshot?.buyAndHoldOpen == null ? null : safeBN(snapshot.buyAndHoldOpen);
  }

  get params(): readonly ParamDeclaration[] {
    return this.runtime.declarations;
  }

  get paramValues(): Readonly<Record<string, number | boolean>> {
    return this.runtime.values;
  }

  get ledger(): SimulatedAccount {
    return this.account;
  }

  /**
   * 交易一根已收盘的 K 线并在收盘求值；`evaluate: false` = 这根的求值作废（账本照常撮合，脚本不跑、不发单）。
   * 脚本出错抛 ScriptError：回测就此失败；模拟部署从上一根的快照重来、这根作废（`stepEngine`）。
   */
  trade(
    candle: ArchiveCandle,
    rates: FundingByHour,
    evaluate = true,
    stopOnLiquidation = false,
    intrabarMinutes?: readonly ArchiveCandle[],
  ): BarEvents {
    const { account } = this;
    const bar = toLedgerBar(candle);
    this.buyAndHoldOpen ??= bar.open;
    const marks = {
      fills: account.fills.length,
      trades: account.trades.length,
      skipped: account.skipped.length,
    };
    // 1. 旧仓开盘已越过强平线先强平，再执行上一根的市价单。2. 本根时段内的整点资金费：按开盘后的仓位、开盘价（不知道盘中几点平的
    // 仓），盘中整点的收入挂起。3. 盘中：强平、挂着的离场单与限价单按本根高低价撮合。4. 挂起的收入：仓位没变才入账。
    const closeTime = candle.time + this.intervalMs;
    const through = this.intrabarThrough;
    const resumed = through !== undefined && through >= candle.time && through < closeTime;
    const paperMinutes = intrabarMinutes !== undefined || resumed;
    const openingLiquidated = !resumed && account.liquidateAtOpen(bar.open, candle.time);
    if (!resumed && (!openingLiquidated || !stopOnLiquidation)) {
      for (const intent of this.pending) account.executeMarket(intent, bar.open, candle.time);
    }
    if (paperMinutes && (!openingLiquidated || !stopOnLiquidation)) {
      const liquidated = this.settlePaperMinutes(
        candle,
        rates,
        intrabarMinutes ?? [],
        resumed ? through : undefined,
      );
      if (!liquidated || !stopOnLiquidation) account.processBar(bar, stopOnLiquidation, true);
    } else if (!openingLiquidated || !stopOnLiquidation) {
      const intrabar = hoursInside(candle.time, this.intervalMs).flatMap((hour) => {
        const rate = rates.get(hour);
        return rate === undefined ? [] : [rate];
      });
      account.settleBarFunding(rates.get(candle.time), intrabar, bar.open);
      account.processBar(bar, stopOnLiquidation);
      account.settleDeferredFunding();
    }
    const liquidated =
      stopOnLiquidation &&
      account.trades.slice(marks.trades).some((trade) => trade.exitTrigger === "liquidation");
    // 5. 收盘求值：市价单排到下一根开盘，挂单 / 撤单立刻生效（从下一根起判断）。
    const signals = liquidated ? [] : this.closeBar(candle, evaluate);
    const reversal = sameEntryReversal(signals, account.position);
    const intents = bindRiskEntries(
      signals,
      candle.close,
      this.szDecimals,
      account.armedExits,
      reversal?.id,
    );
    this.pending = [];
    // 部署在强平那一刻结束，不再求值；清掉未成交单（仓位已被强平，不会再次平仓或扣费）。
    if (liquidated) account.closeOut(bar.open, candle.time);
    for (const intent of intents) {
      if (intent.kind === "notify") continue;
      if (isMarketIntent(intent)) this.pending.push(intent);
      account.place(
        intent,
        bar.close,
        bar.time,
        intent.kind === "exit" && intent.adjusted !== true && intent.fromEntry === reversal?.id
          ? reversal.direction
          : undefined,
      );
    }
    return {
      fills: account.fills.slice(marks.fills),
      trades: account.trades.slice(marks.trades),
      skippedOrders: account.skipped.slice(marks.skipped),
      ...ruleNotifications(intents, candle.time + this.intervalMs),
      equity: {
        time: candle.time + this.intervalMs,
        equity: account.equity(bar.close).toFixed(),
        buyAndHold: buyAndHoldAt(this.initialCapital, this.buyAndHoldOpen, bar.close),
      },
    };
  }

  /** 收盘补处理采集 DO 尚未结算的分钟，沿用盘中检查的资金费与离场顺序。 */
  private settlePaperMinutes(
    candle: ArchiveCandle,
    rates: FundingByHour,
    minutes: readonly ArchiveCandle[],
    through: number | undefined,
  ): boolean {
    const start = candle.time;
    const end = start + this.intervalMs;
    const hours = [start, ...hoursInside(start, this.intervalMs)].filter(
      (hour) => through === undefined || hour > through,
    );
    let next = 0;
    const settle = (until: number, price: string) => {
      for (; next < hours.length && hours[next]! <= until; next++) {
        const rate = rates.get(hours[next]!);
        if (rate !== undefined) this.account.settleFunding(rate, safeBN(price));
      }
    };
    for (const minute of minutes) {
      if (
        minute.time < start ||
        minute.time >= end ||
        (through !== undefined && minute.time <= through)
      )
        continue;
      settle(minute.time, minute.open);
      if (this.account.exitWithin(toLedgerBar(minute)) && this.account.position === null)
        return this.account.trades.at(-1)?.exitTrigger === "liquidation";
    }
    settle(end, candle.close);
    return false;
  }

  /**
   * 预热一根（模拟部署启动前的历史 K 线）：脚本照常求值，让指标与 `state` 走一遍，发出的单子全部丢弃；账本不动。
   * `evaluate: false` = 这根的求值作废。
   */
  warm(candle: ArchiveCandle, evaluate = true): void {
    this.closeBar(candle, evaluate);
  }

  /** 把这根推给信号层：求值并返回发出的单子；作废的那根只记进序列、不求值。 */
  private closeBar(candle: ArchiveCandle, evaluate: boolean): readonly StrategyIntent[] {
    const signal = toSignalBar(candle);
    const position = this.account.position;
    if (evaluate)
      return this.runtime.evaluate(
        signal,
        {
          position:
            position === null
              ? null
              : {
                  direction: position.direction,
                  size: position.size.toFixed(),
                  entryPrice: position.entryPrice.toFixed(),
                  entryId: position.entryId,
                  ...(position.adds === undefined ? {} : { adds: position.adds }),
                },
          equity: this.account.equity(safeBN(candle.close)).toFixed(),
          exits: this.account.armedExits,
          ...this.account.positionTimes,
        },
        candle.time + this.intervalMs,
      );
    this.runtime.skip(signal);
    return [];
  }

  snapshot(): EngineSnapshot {
    return {
      v: 1,
      signal: this.runtime.snapshot(),
      ledger: this.account.snapshot(),
      pending: this.pending,
      buyAndHoldOpen: this.buyAndHoldOpen === null ? null : this.buyAndHoldOpen.toFixed(),
    };
  }
}

export interface StepInput extends EngineSetup {
  readonly snapshot: EngineSnapshot | null;
  /** 刚收盘的那一根（紧接着快照里的最后一根）。 */
  readonly candle: ArchiveCandle;
  readonly intrabarMinutes?: readonly ArchiveCandle[];
  /** 至少覆盖这根 K 线时段的整点资金费；多给的不用。 */
  readonly funding: readonly FundingRate[];
  /** `warmup` = 启动前的历史 K 线：只让指标与 `state` 走一遍，不交易。 */
  readonly mode: "trade" | "warmup";
  /** 仅部署开启：本步被强平即结束，后续意图与收盘求值作废；回测默认继续。 */
  readonly stopOnLiquidation?: boolean;
  /** 实盘只求信号、不撮合；持仓与权益由独立账本注入。 */
  readonly signalOnly?: SignalLedgerView;
}

export interface StepOutcome {
  readonly snapshot: EngineSnapshot;
  readonly events: BarEvents;
  /** 这根的求值出错（这根作废：账本照常撮合，指标与 `state` 停在上一根，不发单）；没出错为 null。 */
  readonly error: BacktestError | null;
  readonly intents?: readonly OrderIntent[];
}

/** 推进一步（模拟部署每根收盘调一次）：快照 + 一根新收盘的 K 线 → 新快照 + 这根的事件。 */
export function stepEngine(input: StepInput): StepOutcome {
  if (input.signalOnly !== undefined) return signalStep(input);
  try {
    return advanceOneBar(input, true);
  } catch (error) {
    if (!(error instanceof ScriptError)) throw error;
    return { ...advanceOneBar(input, false), error: scriptFailure(error, input.candle.time) };
  }
}

/** 实盘沿用同一信号运行时，脚本失败回滚 state / 指标，只把该根加入行情序列。 */
function signalStep(input: StepInput): StepOutcome {
  const before = input.snapshot;
  if (before === null) throw new Error("signal-only evaluation requires a warmed snapshot");
  const runtime = () =>
    createSignalRuntime(
      input.script,
      input.config.params,
      input.locateError,
      before.signal,
      candleReader(input),
      TIMEFRAME_MS[input.config.interval],
      input.dslVersion,
    );
  const signal = toSignalBar(input.candle);
  let current = runtime();
  let intents: readonly StrategyIntent[] = [];
  let failure: BacktestError | null = null;
  try {
    intents = current.evaluate(
      signal,
      input.signalOnly,
      input.candle.time + TIMEFRAME_MS[input.config.interval],
    );
  } catch (error) {
    if (!(error instanceof ScriptError)) throw error;
    current = runtime();
    current.skip(signal);
    failure = scriptFailure(error, input.candle.time);
  }
  return {
    snapshot: { ...before, signal: current.snapshot() },
    events: {
      ...NO_EVENTS,
      ...ruleNotifications(intents, input.candle.time + TIMEFRAME_MS[input.config.interval]),
    },
    error: failure,
    intents: bindRiskEntries(
      intents,
      input.candle.close,
      input.market.szDecimals,
      input.signalOnly?.exits,
      sameEntryReversal(intents, input.signalOnly?.position)?.id,
    ).filter((intent) => intent.kind !== "notify"),
  };
}

/** 推进一步要的东西，除了脚本（作废的那根不跑脚本）。 */
export type StepInputWithoutScript = Omit<StepInput, "script" | "locateError">;

/** 作废的那根不会调到脚本；万一调到了就是引擎的 bug。 */
const NOT_EVALUATED: CompiledScript = () => {
  throw new Error("a voided bar must not evaluate the script");
};

/**
 * 只走账本推进一根（脚本不求值、不发单，指标与 `state` 停在上一根）：暂停中的部署每根这样推进——离场单、强平、资金费照常
 * （spec §5）。只跑可信的引擎代码，不用进沙箱。
 */
export function ledgerStep(input: StepInputWithoutScript): StepOutcome {
  return advanceOneBar({ ...input, script: NOT_EVALUATED }, false);
}

/**
 * 这根的求值被沙箱掐掉了（超 CPU / 超内存，没拿到结果，SIGLA-1870）：这根作废——同只走账本推进，另记下错误。
 */
export function voidStep(input: StepInputWithoutScript, error: BacktestError): StepOutcome {
  return { ...ledgerStep(input), error: { ...error, barTime: input.candle.time } };
}

/**
 * 暂停（spec §5）：撤掉限价 / 突破入场单和待成交的市价入场单；离场单（止损 / 止盈 / 追踪）与待成交的平仓单
 * 照常，持仓继续受保护（SIGLA-1879）。
 */
export function pauseEngine(snapshot: EngineSnapshot): EngineSnapshot {
  return {
    ...snapshot,
    ledger: { ...snapshot.ledger, limitEntries: [] },
    pending: snapshot.pending.filter((intent) => intent.kind === "close"),
  };
}

/**
 * 恢复 / 换版本（spec §5，SIGLA-1879）：账户与持仓不动，信号状态（指标、`state`、K 线）换成刚用历史 K 线预热出来的——
 * 暂停期间脚本没求值，换版本后新脚本的指标是空的，都要重建。换版本（`clearOrders`）按暂停规则撤掉开仓单、保留待成交平仓单；
 * 旧离场单只保留当前仓位的挂载（`armed`），清掉可重挂的意图（`exits`），避免这笔仓位平掉后泄漏到下一笔（SIGLA-2038）。
 */
export function rewarmEngine(
  snapshot: EngineSnapshot,
  warmed: EngineSnapshot,
  options: { readonly clearOrders: boolean },
): EngineSnapshot {
  if (!options.clearOrders) return { ...snapshot, signal: warmed.signal };
  const paused = pauseEngine(snapshot);
  return {
    ...paused,
    signal: warmed.signal,
    ledger: { ...paused.ledger, exits: [] },
  };
}

function advanceOneBar(input: StepInput, evaluate: boolean): StepOutcome {
  const session = new EngineSession(input, input.snapshot);
  let events = NO_EVENTS;
  if (input.mode === "trade") {
    events = session.trade(
      input.candle,
      fundingByHour(input.funding),
      evaluate,
      input.stopOnLiquidation,
      input.intrabarMinutes,
    );
  } else {
    session.warm(input.candle, evaluate);
  }
  return { snapshot: session.snapshot(), events, error: null };
}

export interface WarmupInput extends EngineSetup {
  /** 启动前的历史 K 线（升序，最多 MAX_BARS_BACK 根就够：更早的看不到）。 */
  readonly candles: readonly ArchiveCandle[];
}

export type WarmupOutcome =
  | { readonly ok: true; readonly snapshot: EngineSnapshot }
  | { readonly ok: false; readonly error: BacktestError };

/**
 * 启动模拟部署时一次性预热：从头逐根预热到最后一根，得到第一根交易之前的快照。和启动后逐根推进不同，这里脚本出错就让启动
 * 失败（带出错位置，供 AI 修改），不作废了接着跑。
 */
export function warmupEngine(input: WarmupInput): WarmupOutcome {
  const session = new EngineSession(input, null);
  for (const candle of input.candles) {
    try {
      session.warm(candle);
    } catch (error) {
      if (error instanceof ScriptError)
        return { ok: false, error: scriptFailure(error, candle.time) };
      throw error;
    }
  }
  return { ok: true, snapshot: session.snapshot() };
}

export interface CloseOutInput {
  readonly config: RunConfig;
  readonly market: MarketSpec;
  readonly snapshot: EngineSnapshot;
  /** 平仓参考价（十进制字符串，另加滑点）。 */
  readonly price: string;
  readonly time: number;
}

export interface CloseOutOutcome {
  readonly snapshot: EngineSnapshot;
  /** 平仓那笔（没有仓位则为空）。 */
  readonly fills: readonly Fill[];
  readonly trades: readonly ClosedTrade[];
  /** 停止那一刻的权益点。 */
  readonly equity: EquityPoint;
}

/** 停止模拟部署：仓位按给定价加滑点平掉，挂单全部撤掉（只动账本，不跑脚本，不用进沙箱）。 */
export function closeOutEngine(input: CloseOutInput): CloseOutOutcome {
  const { config, market, snapshot, time } = input;
  const account = SimulatedAccount.restore(snapshot.ledger, market, ledgerCosts(config));
  const price = safeBN(input.price);
  account.closeOut(price, time);
  const base = snapshot.buyAndHoldOpen === null ? null : safeBN(snapshot.buyAndHoldOpen);
  return {
    snapshot: { ...snapshot, ledger: account.snapshot(), pending: [] },
    fills: account.fills,
    trades: account.trades,
    equity: {
      time,
      equity: account.equity(price).toFixed(),
      buyAndHold: buyAndHoldAt(safeBN(config.initialCapital), base, price),
    },
  };
}
