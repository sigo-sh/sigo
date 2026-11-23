import { safeBN } from "@sigla/shared-kernel/server";

import {
  summarizeBacktest,
  type BacktestSummary,
  type EquityPoint,
} from "../calculators/backtestSummary";
import {
  openPositionAt,
  type ClosedTrade,
  type Fill,
  type OpenPositionSnapshot,
  type SkippedOrder,
} from "../ledger/records";
import type { ParamDeclaration } from "../signal/dsl";
import type { RuleNotification } from "../signal/ruleNotifications";
import { ScriptError, type ScriptErrorCode, type SourceLocation } from "../signal/scriptError";
import type { CustomObservationErrorLocation } from "../structured/customObservationSource";
import type { ArchiveCandle, FundingRate } from "../value-objects/marketData";
import { TIMEFRAME_MS, type Timeframe } from "../value-objects/timeframe";
import { DSL_VERSION, ENGINE_VERSION } from "../value-objects/versions";
import {
  EngineSession,
  fundingByHour,
  scriptFailure,
  type BarEvents,
  type EngineSetup,
} from "./session";

// 引擎核心（spec §3 / §7，ADR-0227 第 6 条）：纯函数。输入版本的可执行脚本、运行配置、K 线和资金费，输出结果；
// 不碰网络、存储、时间与随机数——同样的输入跑两遍，结果逐字节相同。回测、模拟运行、实盘运行共用这套语义：一次性回测就是
// 把引擎会话逐根推进到底（`session.ts`，每根的执行顺序也在那里）。
//
// 执行语义：只在 K 线**收盘**时求值；收盘发出的市价单按**下一根开盘价**加滑点成交；最后一根收盘发出的单子没有下一根，不成交。

export interface BacktestInput extends EngineSetup {
  /** 升序、同一周期、同一标的。 */
  readonly candles: readonly ArchiveCandle[];
  /** 整点资金费（HL `fundingHistory`，时刻带几毫秒抖动）；缺了的整点不收付。 */
  readonly funding: readonly FundingRate[];
}

export interface BacktestResult {
  readonly engineVersion: string;
  readonly dslVersion: number;
  readonly coin: string;
  readonly interval: Timeframe;
  /** 实际用到的数据段：首根开盘 → 末根收盘（ms）。 */
  readonly period: { readonly from: number; readonly to: number; readonly bars: number };
  readonly params: readonly ParamDeclaration[];
  readonly paramValues: Readonly<Record<string, number | boolean>>;
  readonly summary: BacktestSummary;
  readonly equityCurve: readonly EquityPoint[];
  readonly trades: readonly ClosedTrade[];
  readonly fills: readonly Fill[];
  readonly skippedOrders: readonly SkippedOrder[];
  readonly notifications?: readonly RuleNotification[];
  readonly openPosition: OpenPositionSnapshot | null;
}

/**
 * 沙箱把整段回测掐掉（超 CPU / 超内存，SIGLA-1870）：由沙箱外壳按平台报错归类产出，不是引擎自己算出来的；和脚本出错一样
 * 记成失败的回测，供 AI 修改。
 */
export type SandboxLimitCode = "cpu_limit_exceeded" | "memory_limit_exceeded";

export type BacktestErrorCode =
  | ScriptErrorCode
  | SandboxLimitCode
  | "no_data"
  | "leverage_exceeds_market"
  | "observation_data_limit";

export interface BacktestError {
  readonly code: BacktestErrorCode;
  readonly message: string;
  /** 出错的那根 K 线（开盘时刻）；与数据无关的错误为 null。 */
  readonly barTime: number | null;
  /** 出错的源码位置；与源码无关（数据、`state` 超限、沙箱上限）或定位不到时为 null（SIGLA-1870）。 */
  readonly location: SourceLocation | null;
  /** 位置落在某个自定义观察点的代码里时：是哪一处、库里哪条哪个修订，以及相对它自己代码的行列（SIG-202）。 */
  readonly observation?: CustomObservationErrorLocation;
}

export type BacktestOutcome =
  | { readonly ok: true; readonly result: BacktestResult }
  | { readonly ok: false; readonly error: BacktestError };

function fail(
  code: BacktestErrorCode,
  message: string,
  barTime: number | null,
  location: SourceLocation | null = null,
): BacktestOutcome {
  return { ok: false, error: { code, message, barTime, location } };
}

function assertCandles(candles: readonly ArchiveCandle[], intervalMs: number): void {
  candles.forEach((candle, index) => {
    const previous = candles[index - 1];
    if (previous !== undefined && candle.time - previous.time < intervalMs) {
      throw new Error("candles must be ascending and one interval apart at least");
    }
  });
}

export function runBacktest(input: BacktestInput): BacktestOutcome {
  const { config, market, candles } = input;
  const intervalMs = TIMEFRAME_MS[config.interval];
  const first = candles[0];
  const last = candles.at(-1);
  if (first === undefined || last === undefined) {
    return fail("no_data", `no ${config.interval} candles for ${config.coin} in the range`, null);
  }
  if (config.leverage > market.maxLeverage) {
    return fail(
      "leverage_exceeds_market",
      `leverage ${config.leverage}x exceeds ${market.coin} max leverage ${market.maxLeverage}x`,
      null,
    );
  }
  assertCandles(candles, intervalMs);

  // 买入持有（spec §4）：首根开盘用全部初始资金 1 倍买入，逐点按收盘价计，不计费用——由会话按首根交易的 K 线算。
  const session = new EngineSession(input, null);
  const rates = fundingByHour(input.funding);
  const equityCurve: EquityPoint[] = [];
  const notifications: RuleNotification[] = [];
  for (const candle of candles) {
    let events: BarEvents;
    try {
      events = session.trade(candle, rates);
    } catch (error) {
      if (error instanceof ScriptError)
        return { ok: false, error: scriptFailure(error, candle.time) };
      throw error;
    }
    if (events.equity !== null) equityCurve.push(events.equity);
    if (events.notifications !== undefined) notifications.push(...events.notifications);
  }

  const account = session.ledger;
  const initialCapital = safeBN(config.initialCapital);
  const lastClose = safeBN(last.close);
  const finalEquity = account.equity(lastClose);
  const position = account.position;
  return {
    ok: true,
    result: {
      engineVersion: ENGINE_VERSION,
      dslVersion: DSL_VERSION,
      coin: market.coin,
      interval: config.interval,
      period: { from: first.time, to: last.time + intervalMs, bars: candles.length },
      params: session.params,
      paramValues: session.paramValues,
      summary: summarizeBacktest({
        initialCapital,
        finalEquity,
        periodMs: last.time + intervalMs - first.time,
        trades: account.trades,
        curve: equityCurve,
        fees: account.totalFees,
        funding: account.totalFunding,
      }),
      equityCurve,
      trades: account.trades,
      fills: account.fills,
      skippedOrders: account.skipped,
      ...(notifications.length === 0 ? {} : { notifications }),
      openPosition: position === null ? null : openPositionAt(position, lastClose),
    },
  };
}
