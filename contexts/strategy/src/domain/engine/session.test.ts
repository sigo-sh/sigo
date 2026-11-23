import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { compileForTest } from "../script/__fixtures__/loadCompiled";
import type { CompiledScript } from "../signal/dsl";
import { listOfficialTemplates } from "../templates/officialTemplates";
import type { ArchiveCandle, FundingRate, MarketSpec } from "../value-objects/marketData";
import { RunConfigSchema, type RunConfig } from "../value-objects/runConfig";
import { TIMEFRAME_MS } from "../value-objects/timeframe";
import { runBacktest, type BacktestResult } from "./backtest";
import {
  closeOutEngine,
  stepEngine,
  warmupEngine,
  type BarEvents,
  type EngineSnapshot,
} from "./session";

// 推进一步（SIGLA-1877，spec §1「回测、模拟运行执行同一个引擎」）：模拟部署每根收盘推进一步，两根之间状态落盘。
// 判据：同一段数据，一次性回测与逐根推进（每根之后快照都做一次 JSON 往返）的结果完全相同。

const T0 = Date.UTC(2025, 0, 1);
const HOUR = TIMEFRAME_MS["1h"];
const MARKET: MarketSpec = {
  coin: "TEST",
  szDecimals: 3,
  maxLeverage: 20,
  marginTiers: [
    { lowerBound: "0", maxLeverage: 20 },
    { lowerBound: "500000", maxLeverage: 10 },
  ],
};

/** 确定性的锯齿 + 趋势 + 偶发跳空行情：够长、有涨有跌，各种离场单与强平都会被触到。 */
function candles(count: number, step = HOUR): ArchiveCandle[] {
  return Array.from({ length: count }, (_, index) => {
    const drift = index < count / 2 ? index * 0.05 : (count - index) * 0.05;
    const close = 100 + 12 * Math.sin(index / 5) + 4 * Math.sin(index / 1.7) + drift;
    const gap = index % 37 === 0 ? 6 : 0;
    const open = close - 1.2 + gap;
    return {
      time: T0 + index * step,
      open: open.toFixed(3),
      high: (Math.max(open, close) + 1.5 + (index % 5) * 0.3).toFixed(3),
      low: (Math.min(open, close) - 1.5 - (index % 3) * 0.4).toFixed(3),
      close: close.toFixed(3),
      volume: String(10 + (index % 7)),
    };
  });
}

/** 每个整点都有资金费（带 HL 的毫秒抖动），正负交替、偶尔缺一个整点。 */
function funding(count: number): FundingRate[] {
  return Array.from({ length: count }, (_, index) => ({
    time: T0 + index * HOUR + 7,
    rate: (((index % 3) - 1) * 0.0001 + 0.00002).toFixed(6),
  })).filter((_, index) => index % 11 !== 5);
}

/** 尽量多地走到账本的各条路径：多空、反手、限价入场、止损 / 止盈 / 追踪、撤单、`state`。 */
const busy: CompiledScript = ({ ta, strategy, close, high, low, state }) => {
  const fast = ta.ema(close, 5);
  const slow = ta.sma(close, 13);
  const rsi = ta.rsi(close, 7);
  const up = ta.crossover(fast, slow);
  const down = ta.crossunder(fast, slow);
  const count = typeof state["bars"] === "number" ? state["bars"] : 0;
  state["bars"] = count + 1;
  if (up) {
    strategy.entry("L", "long", { qty: 150, reason: `rsi ${rsi.toFixed(1)}` });
    strategy.exit("L-x", "L", { stop: close.at(0) - 4, limit: close.at(0) + 6 });
    strategy.exit("L-t", "L", { trail_offset: 3 });
  }
  if (down) {
    strategy.entry("S", "short", { qty: 2000, qty_type: "cash" });
    strategy.exit("S-x", "S", {
      stop: high.at(1) + 2,
      trail_offset: 2.5,
      trail_price: low.at(0) - 1,
    });
  }
  if (count % 17 === 3)
    strategy.entry("D", "long", { qty: 1.5, qty_type: "fixed", limit: low.at(0) - 1 });
  if (count % 17 === 9) strategy.cancel("D");
  if (count % 29 === 20) strategy.close("L", { reason: "time" });
  // 后段才开、不挂离场单的高杠杆多单：跌几个百分点就触到强平价，强平后用剩余现金继续。
  if (count > 450 && count % 23 === 11) strategy.entry("X", "long", { qty: 1400 });
  if (count > 450 && count % 23 === 17) strategy.close("X");
};

function configFor(overrides: Partial<Record<string, unknown>> = {}): RunConfig {
  return RunConfigSchema.parse({
    coin: "TEST",
    interval: "1h",
    leverage: 15,
    costs: { slippageBps: 7, hlFeeRate: "0.00045" },
    ...overrides,
  });
}

interface Stepped {
  readonly events: BarEvents[];
  readonly snapshot: EngineSnapshot | null;
}

/** 逐根推进；每根只给这根时段的资金费（同生产），每根之后快照做一次 JSON 往返（模拟落盘再读回）。 */
function stepThrough(
  script: CompiledScript,
  config: RunConfig,
  rows: readonly ArchiveCandle[],
  rates: readonly FundingRate[],
): Stepped {
  let snapshot: EngineSnapshot | null = null;
  const events: BarEvents[] = [];
  const span = TIMEFRAME_MS[config.interval];
  for (const candle of rows) {
    const step = stepEngine({
      script,
      config,
      market: MARKET,
      snapshot,
      candle,
      funding: rates.filter((rate) => rate.time >= candle.time && rate.time < candle.time + span),
      mode: "trade",
    });
    if (step.error !== null) throw new Error(step.error.message);
    events.push(step.events);
    snapshot = JSON.parse(JSON.stringify(step.snapshot)) as EngineSnapshot;
  }
  return { events, snapshot };
}

function backtest(
  script: CompiledScript,
  config: RunConfig,
  rows: readonly ArchiveCandle[],
  rates: readonly FundingRate[],
): BacktestResult {
  const outcome = runBacktest({ script, config, market: MARKET, candles: rows, funding: rates });
  if (!outcome.ok) throw new Error(outcome.error.message);
  return outcome.result;
}

describe("推进一步 = 一次性回测（spec §1）", () => {
  const rows = candles(600);
  const rates = funding(600);

  it.each([
    ["满仓加杠杆、离场单、限价、资金费、强平", busy, configFor()],
    ["低杠杆", busy, configFor({ leverage: 1 })],
  ])("%s：逐根推进与一次性回测的成交、平仓、跳过的单子、权益曲线完全相同", (_, script, config) => {
    const whole = backtest(script, config, rows, rates);
    const stepped = stepThrough(script, config, rows, rates);
    expect(whole.trades.length).toBeGreaterThan(5);
    expect(stepped.events.flatMap((bar) => bar.fills)).toEqual(whole.fills);
    expect(stepped.events.flatMap((bar) => bar.trades)).toEqual(whole.trades);
    expect(stepped.events.flatMap((bar) => bar.skippedOrders)).toEqual(whole.skippedOrders);
    expect(stepped.events.map((bar) => bar.equity)).toEqual(whole.equityCurve);
  });

  it("4h：一根里有多个整点的资金费（开盘之后的整点提前扣 / 撑过才入账）也逐根推进与一次性回测相同", () => {
    const bars = candles(300, TIMEFRAME_MS["4h"]);
    const hourly = funding(300 * 4);
    const config = configFor({ interval: "4h", leverage: 8 });
    const whole = backtest(busy, config, bars, hourly);
    const stepped = stepThrough(busy, config, bars, hourly);
    expect(whole.trades.some((trade) => trade.funding !== "0")).toBe(true);
    expect(stepped.events.flatMap((bar) => bar.trades)).toEqual(whole.trades);
    expect(stepped.events.map((bar) => bar.equity)).toEqual(whole.equityCurve);
  });

  it("指标状态里的无穷大经快照往返不变（JSON 表示不了，不能当 NaN 存）", () => {
    const infinite: CompiledScript = ({ ta, strategy, close, state }) => {
      const n = (typeof state["n"] === "number" ? state["n"] : 0) + 1;
      state["n"] = n;
      const average = ta.sma(n % 7 === 0 ? Number.POSITIVE_INFINITY : close.at(0), 3);
      if (average === Number.POSITIVE_INFINITY) strategy.entry("L", "long");
      else strategy.close("L");
    };
    const config = configFor({ leverage: 1 });
    const bars = rows.slice(0, 60);
    const whole = backtest(infinite, config, bars, []);
    expect(whole.trades.length).toBeGreaterThan(3);
    expect(stepThrough(infinite, config, bars, []).events.flatMap((bar) => bar.trades)).toEqual(
      whole.trades,
    );
  });

  it("强平真的发生过（保证上面那组覆盖到强平路径）", () => {
    const whole = backtest(busy, configFor(), rows, rates);
    expect(whole.trades.some((trade) => trade.exitTrigger === "liquidation")).toBe(true);
    expect(whole.trades.some((trade) => trade.exitTrigger === "trailing_stop")).toBe(true);
    expect(whole.fills.some((fill) => fill.trigger === "limit")).toBe(true);
  });

  it("回看上限 5000 根：`close.at(5001)` 报错（两种走法同一口径，部署只带这么多历史）", () => {
    const deep: CompiledScript = ({ close }) => void close.at(5001);
    const outcome = runBacktest({
      script: deep,
      config: configFor(),
      market: MARKET,
      candles: rows.slice(0, 3),
      funding: [],
    });
    expect(!outcome.ok && outcome.error.code).toBe("invalid_argument");
    const edge: CompiledScript = ({ close, strategy }) => {
      if (Number.isNaN(close.at(5000))) strategy.cancel("noop");
    };
    expect(
      runBacktest({
        ...{ script: edge, config: configFor(), market: MARKET },
        candles: rows.slice(0, 3),
        funding: [],
      }).ok,
    ).toBe(true);
  });

  it.each(listOfficialTemplates().map((template) => [template.id, template.source] as const))(
    "官方模板 %s：逐根推进与一次性回测相同",
    (_, source) => {
      const { script } = compileForTest(source);
      const config = configFor({ leverage: 2 });
      const whole = backtest(script, config, rows, rates);
      const stepped = stepThrough(script, config, rows, rates);
      expect(stepped.events.flatMap((bar) => bar.trades)).toEqual(whole.trades);
      expect(stepped.events.map((bar) => bar.equity)).toEqual(whole.equityCurve);
    },
  );
});

/** 按给定模式逐根推进（快照每根 JSON 往返），收集每根的产出。 */
function stepAll(
  script: CompiledScript,
  rows: readonly ArchiveCandle[],
  modeOf: (index: number) => "trade" | "warmup",
  from: EngineSnapshot | null = null,
) {
  let snapshot = from;
  const steps = rows.map((candle, index) => {
    const step = stepEngine({
      script,
      config: configFor({ leverage: 1 }),
      market: MARKET,
      snapshot,
      candle,
      funding: [],
      mode: modeOf(index),
    });
    snapshot = JSON.parse(JSON.stringify(step.snapshot)) as EngineSnapshot;
    return step;
  });
  return { steps, snapshot };
}

describe("预热（模拟部署启动前的历史 K 线）", () => {
  const rows = candles(60);
  /** 第 31 根（state 计数）且 SMA(20) 已有值时开多：冷启动时第 31 根 SMA 早有值，用计数区分预热与否。 */
  const counted: CompiledScript = ({ ta, strategy, close, state }) => {
    const n = (typeof state["n"] === "number" ? state["n"] : 0) + 1;
    state["n"] = n;
    const sma = ta.sma(close, 20);
    if (n === 25) strategy.entry("early", "long");
    if (n === 31 && !Number.isNaN(sma))
      strategy.entry("L", "long", { reason: `sma ${sma.toFixed(2)}` });
  };

  it("预热的 K 线照常求值（指标与 state 走一遍），发出的单子全部丢弃，不产生成交与权益点", () => {
    const { steps } = stepAll(counted, rows, (index) => (index < 30 ? "warmup" : "trade"));
    expect(steps.slice(0, 30).every((step) => step.events.equity === null)).toBe(true);
    const fills = steps.flatMap((step) => step.events.fills);
    // 预热期第 25 根的 early 单被丢弃；第 31 根（第一根交易的 K 线）发出的 L 在第 32 根开盘成交。
    expect(fills.map((fill) => [fill.orderId, fill.time])).toEqual([["L", rows[31]?.time]]);
    expect(fills[0]?.reason).toBe(
      `sma ${(rows.slice(11, 31).reduce((sum, row) => sum + Number(row.close), 0) / 20).toFixed(2)}`,
    );
  });

  it("买入持有从第一根交易的 K 线开盘算起", () => {
    const { steps } = stepAll(counted, rows, (index) => (index < 30 ? "warmup" : "trade"));
    const first = steps[30]?.events.equity;
    const bar = rows[30];
    if (bar === undefined) throw new Error("no bar");
    expect(first?.buyAndHold).toBe(new BigNumber(10_000).times(bar.close).div(bar.open).toFixed());
  });
});

describe("单根求值出错：这根作废（模拟部署继续推进）", () => {
  const rows = candles(12);
  /** 第 3 根开多；第 4 根收盘挂一个远在上方的止损（第 5 根盘中必触发）；第 5 根脚本抛错；state 计数看这根是否被记上。 */
  const flaky: CompiledScript = ({ strategy, close, state }) => {
    const n = (typeof state["n"] === "number" ? state["n"] : 0) + 1;
    state["n"] = n;
    if (n === 3) strategy.entry("L", "long");
    if (n === 4) strategy.exit("SL", "L", { stop: close.at(0) * 10 });
    if (n === 5) throw new Error("boom");
    if (n === 6) strategy.close("L");
  };

  it("报出错误与那根 K 线；账本照常撮合（这根里止损照样成交），指标与 state 停在上一根", () => {
    const { steps } = stepAll(flaky, rows, () => "trade");
    const failed = steps[4];
    expect(failed?.error).toMatchObject({ code: "runtime_error", barTime: rows[4]?.time });
    expect(failed?.error?.message).toContain("boom");
    // 第 4 根收盘挂上的止损远在上方：第 5 根（出错那根）一开盘就触发，照样成交。
    expect(failed?.events.trades.map((trade) => trade.exitTrigger)).toEqual(["stop"]);
    expect(failed?.events.equity).not.toBeNull();
    // 出错那根的 state 自增没记上：之后每根 n 还是 5、每根都出错（连续出错自动暂停是 SIGLA-1879 的事）。
    expect(steps.map((step) => step.error !== null)).toEqual(rows.map((_, index) => index >= 4));
  });
});

describe("启动时一次性预热（warmupEngine）", () => {
  const rows = candles(40);
  const script: CompiledScript = ({ ta, close, state, strategy }) => {
    state["n"] = (typeof state["n"] === "number" ? state["n"] : 0) + 1;
    if (ta.crossover(ta.ema(close, 3), ta.sma(close, 8))) strategy.entry("L", "long");
  };

  it("与逐根预热得到同样的快照", () => {
    const warmed = warmupEngine({
      script,
      config: configFor({ leverage: 1 }),
      market: MARKET,
      candles: rows,
    });
    const { snapshot } = stepAll(script, rows, () => "warmup");
    expect(warmed).toEqual({ ok: true, snapshot });
  });

  it("预热时脚本出错：启动失败，带出错那根与源码位置", () => {
    const { script: broken, locateError } = compileForTest(
      "const n = close.at(0);\nif (n > 0) {\n  const b: any = null;\n  b.call(n);\n}",
    );
    const warmed = warmupEngine({
      script: broken,
      locateError,
      config: configFor({ leverage: 1 }),
      market: MARKET,
      candles: rows,
    });
    expect(warmed).toMatchObject({
      ok: false,
      error: { code: "runtime_error", barTime: rows[0]?.time, location: { line: 4, column: 5 } },
    });
  });
});

describe("停止：按给定价平仓（closeOutEngine）", () => {
  const rows = candles(10);
  const script: CompiledScript = ({ strategy, close, state }) => {
    state["n"] = (typeof state["n"] === "number" ? state["n"] : 0) + 1;
    if (state["n"] === 2) {
      strategy.entry("L", "long", { qty: 50 });
      strategy.exit("SL", "L", { stop: close.at(0) / 2 });
      strategy.entry("D", "long", { limit: close.at(0) / 3 });
    }
  };

  it("仓位按给定价加滑点平掉、计手续费；挂着的限价单与离场单全部撤掉", () => {
    const { snapshot } = stepAll(script, rows, () => "trade");
    if (snapshot === null) throw new Error("no snapshot");
    expect(snapshot.ledger.position).not.toBeNull();
    const stopped = closeOutEngine({
      config: configFor({ leverage: 1 }),
      market: MARKET,
      snapshot,
      price: "105",
      time: T0 + 99 * HOUR,
    });
    // 滑点 7 bp：平多按 105 × (1 − 0.0007) = 104.9265，HL 价格精度（5 位有效数字）向下取到 104.92。
    expect(stopped.fills).toMatchObject([
      {
        orderId: "deployment_stop",
        action: "close",
        side: "sell",
        price: "104.92",
        trigger: "market",
        reason: "deployment stopped",
      },
    ]);
    expect(stopped.trades).toHaveLength(1);
    expect(stopped.snapshot.ledger).toMatchObject({
      position: null,
      limitEntries: [],
      exits: [],
      armed: [],
    });
    expect(stopped.equity).toEqual({
      time: T0 + 99 * HOUR,
      equity: stopped.snapshot.ledger.cash,
      buyAndHold: expect.any(String),
    });
  });

  it("没有仓位：不成交，只撤挂单", () => {
    const { snapshot } = stepAll(script, rows.slice(0, 2), () => "trade");
    if (snapshot === null) throw new Error("no snapshot");
    const stopped = closeOutEngine({
      config: configFor({ leverage: 1 }),
      market: MARKET,
      snapshot,
      price: "105",
      time: T0 + 99 * HOUR,
    });
    expect(stopped.fills).toEqual([]);
    expect(stopped.snapshot.ledger.limitEntries).toEqual([]);
    expect(stopped.snapshot.ledger.cash).toBe(snapshot.ledger.cash);
  });
});
