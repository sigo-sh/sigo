import { DatabaseSync } from "node:sqlite";
import { runInThisContext } from "node:vm";

import { describe, expect, it } from "vitest";

import { SCALING_EXAMPLE } from "../domain/guide/scalingGuide";
import { STRUCTURED_STRATEGY_EXAMPLE } from "../domain/guide/structuredStrategyGuide";
import { TIMEFRAME_MS } from "../domain/value-objects/timeframe";
import { archiveKeys } from "../infrastructure/archive/chunkFormat";
import { SAMPLE_ARCHIVE_RANGE, SAMPLE_CHUNKS } from "../infrastructure/archive/sampleArchive";
import { createInProcessStrategyRpc } from "../testing/inProcessStrategyRpc";

// 加仓 + 减仓（SIG-205，spec §14.4）：主 seam = 策略 RPC + 进程内替身（真校验、真引擎）。只看保存结果、校验问题与回测成交。
// 合成 K 线在样例市场（BTC 4h，szDecimals 5，40x 档维持保证金率 1.25%）上；默认滑点 5 bp、HL 费率 4.5 bp、builder fee 5 bp。

function rpcHarness(chunks?: ReadonlyMap<string, unknown>) {
  return createInProcessStrategyRpc(
    {
      openDatabase: () => new DatabaseSync(":memory:"),
      evaluate: (source, filename) => runInThisContext(source, { filename }),
    },
    chunks,
  );
}

type Rpc = ReturnType<typeof rpcHarness>;
type Content = Parameters<Rpc["saveStrategyVersion"]>[0]["request"];

const BAR = TIMEFRAME_MS[SAMPLE_ARCHIVE_RANGE.interval];
const barTime = (index: number) => SAMPLE_ARCHIVE_RANGE.from + index * BAR;

/** 样例市场（BTC 4h）上换成给定的 K 线：每根 `[open, high, low, close]`，从样例区间起点逐根排。 */
function syntheticArchive(bars: readonly (readonly [number, number, number, number])[]) {
  const { coin, interval } = SAMPLE_ARCHIVE_RANGE;
  const month = "2025-01";
  const candles = bars.map(([open, high, low, close], index) => [
    barTime(index),
    String(open),
    String(high),
    String(low),
    String(close),
    "1",
  ]);
  const marketKey = archiveKeys.market(coin);
  return new Map<string, unknown>([
    [marketKey, SAMPLE_CHUNKS.get(marketKey)],
    [
      archiveKeys.candles(coin, interval, month),
      { v: 1, coin, interval, month, revision: 1, candles },
    ],
  ]);
}

const flat = (price: number, count: number) =>
  Array.from({ length: count }, () => [price, price, price, price] as const);

async function saveVersion(rpc: Rpc, content: Content) {
  const saved = await rpc.saveStrategyVersion({ ownerId: "owner", request: content });
  if (!saved.ok) throw new Error(JSON.stringify(saved));
  return saved.version.id;
}

async function backtest(
  rpc: Rpc,
  content: Content,
  options: {
    readonly leverage?: number;
    readonly params?: Record<string, number>;
    readonly costs?: { readonly slippageBps: number; readonly hlFeeRate: string };
  } = {},
) {
  const versionId = await saveVersion(rpc, content);
  const result = await rpc.runStrategyBacktest({
    ownerId: "owner",
    request: {
      versionId,
      config: {
        coin: "BTC",
        interval: "4h",
        leverage: options.leverage ?? 2,
        params: options.params ?? {},
        ...(options.costs === undefined ? {} : { costs: options.costs }),
      },
      lookback: { amount: 1, unit: "years" },
    },
  });
  if (!result.ok) throw new Error(result.error);
  if (result.backtest.outcome.status !== "completed") {
    throw new Error(JSON.stringify(result.backtest.outcome));
  }
  const details = await rpc.getBacktestDetails("owner", result.backtest.id);
  if (!details.ok) throw new Error(details.error);
  return { report: result.backtest.outcome.result, ...details.details };
}

describe("减仓：按比例平，按 HL 数量精度向下取整", () => {
  it("每根平一半：0.00005 → 平 0.00002（0.000025 截到 lot）→ 0.00001 → 0.00001，再平一半取整为 0 就跳过并记原因", async () => {
    const rpc = rpcHarness(syntheticArchive(flat(100_000, 6)));
    const result = await backtest(rpc, {
      name: "Trim",
      source: `state.n = (state.n ?? 0) + 1;
if (state.n === 1) strategy.entry("L", "long", { qty: 0.00005, qty_type: "fixed" });
if (state.n >= 2) strategy.close("L", { qty_percent: 50, reason: "Trim half" });
`,
    });
    // 开多按 100000 × (1 + 5 bp) = 100050 成交，平多按 99950
    expect(
      result.fills.map(({ time, action, size, price, reason }) => [
        time,
        action,
        size,
        price,
        reason,
      ]),
    ).toEqual([
      [barTime(1), "open", "0.00005", "100050", null],
      [barTime(2), "close", "0.00002", "99950", "Trim half"],
      [barTime(3), "close", "0.00001", "99950", "Trim half"],
      [barTime(4), "close", "0.00001", "99950", "Trim half"],
    ]);
    expect(result.skippedOrders).toEqual([
      { time: barTime(5), orderId: "L", reason: "size_below_lot" },
    ]);
    expect(
      result.trades.map(({ size, entryPrice, exitOrderId }) => [size, entryPrice, exitOrderId]),
    ).toEqual([
      ["0.00002", "100050", "L"],
      ["0.00001", "100050", "L"],
      ["0.00001", "100050", "L"],
    ]);
    expect(result.report.openPosition).toMatchObject({
      entryId: "L",
      size: "0.00001",
      entryPrice: "100050",
    });
    // 开仓手续费按比例分给每次减仓：0.00002 的那笔分到 2/5（HL 4.5 bp × 5.0025 = 0.002251125），再加上自己的平仓费
    // 99950 × 0.00002 × 4.5 bp = 0.00089955
    expect(result.trades[0]!.hlFee).toBe("0.0018");
  });

  it("qty_percent 不在 (0, 100] 时这根求值出错", async () => {
    const rpc = rpcHarness(syntheticArchive(flat(100_000, 3)));
    const versionId = await saveVersion(rpc, {
      name: "Bad trim",
      source: `strategy.close("L", { qty_percent: 150 });\n`,
    });
    const result = await rpc.runStrategyBacktest({
      ownerId: "owner",
      request: {
        versionId,
        config: { coin: "BTC", interval: "4h", leverage: 2, params: {} },
        lookback: { amount: 1, unit: "years" },
      },
    });
    if (!result.ok) throw new Error(result.error);
    expect(result.backtest.outcome).toMatchObject({
      status: "failed",
      error: {
        code: "invalid_order",
        message: 'strategy.close("L"): qty_percent must be greater than 0 and at most 100',
      },
    });
  });
});

describe("加仓：均价、逐仓保证金、强平价按 HL 逐仓口径重算", () => {
  // 10x。第 1 根开多 0.001 @ 100050；第 2 根同向加 0.001 @ 96048（96000 + 5 bp）。
  // 均价 98049；逐仓保证金 = 两笔名义 ÷ 10 − 四笔手续费 = 19.6098 − 0.1862931 = 19.4235069；
  // 强平价 = 98049 − (19.4235069 − 196.098 × 1.25%) ÷ 0.002 ÷ (1 − 1.25%) = 89455.4395…（HL liquidations 文档公式）。
  // 没重算的话旧仓位的强平价是 91281.06：第 3 根最低 90000 会被强平，重算后不会；第 4 根跌到 85000 才按 89455 强平。
  const bars = [
    [100_000, 100_000, 100_000, 100_000],
    [100_000, 100_000, 100_000, 100_000],
    [96_000, 96_000, 96_000, 96_000],
    [96_000, 96_000, 90_000, 92_000],
    [92_000, 92_000, 85_000, 86_000],
  ] as const;
  const source = `state.n = (state.n ?? 0) + 1;
if (state.n === 1) strategy.entry("L", "long", { qty: 0.001, qty_type: "fixed" });
if (state.n === 2) strategy.add("L", { qty: 0.001, qty_type: "fixed", reason: "Average down" });
`;

  it("加仓并进同一笔仓位，第 3 根没被旧强平价打掉，第 4 根按新强平价强平、没退回的保证金按新保证金算", async () => {
    const rpc = rpcHarness(syntheticArchive(bars));
    const result = await backtest(rpc, { name: "Average down", source }, { leverage: 10 });
    expect(
      result.fills.map(({ time, action, size, price, trigger, reason }) => [
        time,
        action,
        size,
        price,
        trigger,
        reason,
      ]),
    ).toEqual([
      [barTime(1), "open", "0.001", "100050", "market", null],
      [barTime(2), "open", "0.001", "96048", "market", "Average down"],
      [barTime(4), "close", "0.002", "89455", "liquidation", null],
    ]);
    expect(result.trades).toHaveLength(1);
    expect(result.trades[0]).toMatchObject({
      entryId: "L",
      size: "0.002",
      entryTime: barTime(1),
      entryPrice: "98049",
      exitPrice: "89455",
      exitTrigger: "liquidation",
      // 强平时本仓剩余保证金：19.4235069 + (89455 − 98049) × 0.002
      forfeitedMargin: "2.2355069",
      // 开仓与加仓两笔的手续费都记在这笔交易上
      hlFee: "0.0882441",
      builderFee: "0.098049",
    });
  });

  it("MAE / MFE 分段累计：1 @ 100 开多、跌到 90、120 加 1（均价 110），MAE 是 −10 而不是按加仓后数量算的 −40", async () => {
    const rpc = rpcHarness(
      syntheticArchive([
        [100, 100, 100, 100],
        [100, 100, 90, 95],
        [120, 120, 120, 120],
        [120, 120, 120, 120],
      ]),
    );
    const result = await backtest(
      rpc,
      {
        name: "Excursions across an add",
        source: `state.n = (state.n ?? 0) + 1;
if (state.n === 1) strategy.entry("L", "long", { qty: 1, qty_type: "fixed" });
if (state.n === 2) strategy.add("L", { qty: 1, qty_type: "fixed" });
if (state.n === 3) strategy.close("L");
`,
      },
      { costs: { slippageBps: 0, hlFeeRate: "0" } },
    );
    expect(result.trades).toMatchObject([
      {
        size: "2",
        entryPrice: "110",
        exitPrice: "120",
        grossPnl: "20",
        mae: "-10",
        mfe: "20",
        // 占加仓后开仓名义 220 的百分比
        maePct: "-4.5455",
        mfePct: "9.0909",
      },
    ]);
  });

  it("加仓只作用于收盘时由同一张 entry 开出、还开着的仓位：空仓或别的 entry 的仓位上忽略", async () => {
    const rpc = rpcHarness(syntheticArchive(flat(100_000, 4)));
    const result = await backtest(rpc, {
      name: "Add guard",
      source: `state.n = (state.n ?? 0) + 1;
strategy.add("L", { qty: 0.001, qty_type: "fixed" });
if (state.n === 1) strategy.entry("S", "short", { qty: 0.001, qty_type: "fixed" });
`,
    });
    expect(result.fills.map(({ action, orderId }) => [action, orderId])).toEqual([["open", "S"]]);
    expect(result.skippedOrders).toEqual([]);
  });
});

const close = { kind: "observation", id: "close" } as const;
const rsi = { kind: "observation", id: "rsi" } as const;
const gain = { kind: "observation", id: "gain" } as const;
const parameter = (id: string) => ({ kind: "parameter", id }) as const;
const percent = (value: number) => ({ kind: "percent", value }) as const;
const compare = (op: "lt" | "gte", left: typeof close | typeof gain, value: number) =>
  ({ kind: "compare", op, left, right: parameter(String(value)) }) as const;
const crossing = (direction: "above" | "below", left: typeof close | typeof rsi, value: number) =>
  ({ kind: "cross", direction, left, right: parameter(String(value)) }) as const;
/** 规则里用到的阈值都写成参数（ID 即数值），参数标题同 ID。 */
const levels = (...values: readonly number[]) =>
  values.map((value) => ({
    id: String(value),
    title: `Level ${value}`,
    kind: "float" as const,
    defval: value,
  }));

describe("结构化加仓 / 减仓", () => {
  it("结构化定义与手写等价代码在样例归档上回测逐字节一致（加仓、减仓、平仓、开仓都发生）", async () => {
    const rpc = rpcHarness();
    const structured = await backtest(rpc, {
      name: "Structured scaling",
      definition: {
        schemaVersion: 1,
        parameters: levels(70, 60, 30, 40),
        observations: [
          { id: "close", kind: "price", field: "close" },
          { id: "rsi", kind: "indicator", indicator: "rsi", source: close, length: 14 },
        ],
        rules: {
          entryExit: [
            {
              id: "exit",
              condition: crossing("above", rsi, 70),
              action: { kind: "close", entryId: "dip", reason: "RSI overbought" },
            },
            {
              id: "trim",
              condition: crossing("above", rsi, 60),
              action: { kind: "reduce", entryId: "dip", percent: 50, reason: "Take some profit" },
            },
            {
              id: "average-down",
              condition: crossing("below", rsi, 30),
              action: {
                kind: "add",
                entryId: "dip",
                size: { kind: "percent_of_equity", value: 20 },
                reason: "Average down",
              },
            },
            {
              id: "buy",
              condition: crossing("below", rsi, 40),
              action: {
                kind: "open",
                entryId: "dip",
                direction: "long",
                size: { kind: "percent_of_equity", value: 40 },
                reason: "RSI dip",
              },
            },
          ],
        },
      },
    });
    const handWritten = await backtest(rpc, {
      name: "Hand-written scaling",
      source: `const rsi = ta.rsi(close, 14);
const overbought = ta.crossover(rsi, 70);
const recovering = ta.crossover(rsi, 60);
const oversold = ta.crossunder(rsi, 30);
const dip = ta.crossunder(rsi, 40);
const holding = strategy.position_entry_id === "dip";
if (overbought) strategy.close("dip", { reason: "RSI overbought" });
else if (recovering && holding) strategy.close("dip", { qty_percent: 50, reason: "Take some profit" });
else if (oversold && holding && strategy.position_adds < 3) strategy.add("dip", { qty: 20, qty_type: "percent_of_equity", reason: "Average down" });
else if (dip && !(holding && strategy.position_size > 0)) strategy.entry("dip", "long", { qty: 40, qty_type: "percent_of_equity", reason: "RSI dip" });
`,
    });
    const reasons = new Set(structured.fills.map((fill) => fill.reason));
    expect(reasons).toEqual(
      new Set(["RSI dip", "Average down", "Take some profit", "RSI overbought"]),
    );
    expect(JSON.stringify(structured.fills)).toBe(JSON.stringify(handWritten.fills));
    expect(JSON.stringify(structured.trades)).toBe(JSON.stringify(handWritten.trades));
    expect(JSON.stringify(structured.skippedOrders)).toBe(
      JSON.stringify(handWritten.skippedOrders),
    );
    expect(JSON.stringify(structured.equityCurve)).toBe(JSON.stringify(handWritten.equityCurve));
  });

  it("加仓规则只在它的仓位开着时才算成立：排在开仓上面也不会在空仓时把开仓压住", async () => {
    const rpc = rpcHarness(syntheticArchive(flat(100_000, 4)));
    const result = await backtest(rpc, {
      name: "Add above open",
      definition: {
        schemaVersion: 1,
        parameters: levels(200_000),
        observations: [{ id: "close", kind: "price", field: "close" }],
        rules: {
          entryExit: [
            {
              id: "add",
              condition: compare("lt", close, 200_000),
              action: { kind: "add", entryId: "L", size: { kind: "fixed", value: 0.001 } },
            },
            {
              id: "open",
              condition: compare("lt", close, 200_000),
              action: {
                kind: "open",
                entryId: "L",
                direction: "long",
                size: { kind: "fixed", value: 0.002 },
              },
            },
          ],
        },
      },
    });
    expect(result.fills.map(({ time, size }) => [time, size])).toEqual([
      [barTime(1), "0.002"],
      [barTime(2), "0.001"],
      [barTime(3), "0.001"],
    ]);
  });

  describe("每笔仓位最多加 N 次（缺省 3，可参数化）；到上限后加仓规则不算成立，不压下面的规则", () => {
    const alwaysTrue = compare("lt", close, 200_000);
    const definition = (maxAdds?: ReturnType<typeof parameter>) => ({
      schemaVersion: 1,
      parameters: [
        ...levels(200_000),
        { id: "maxAdds", title: "Max adds", kind: "int" as const, defval: 2 },
      ],
      observations: [{ id: "close", kind: "price", field: "close" }],
      rules: {
        entryExit: [
          {
            id: "add",
            condition: alwaysTrue,
            action: {
              kind: "add",
              entryId: "L",
              size: { kind: "fixed", value: 0.001 },
              ...(maxAdds === undefined ? {} : { maxAdds }),
            },
          },
          {
            id: "open",
            condition: alwaysTrue,
            action: {
              kind: "open",
              entryId: "L",
              direction: "long",
              size: { kind: "fixed", value: 0.002 },
            },
          },
          { id: "after-limit", condition: alwaysTrue, action: { kind: "notify" } },
        ],
      },
    });
    const addFills = (fills: readonly { readonly size: string }[]) =>
      fills.filter((fill) => fill.size === "0.001").length;

    it("缺省 3 次：加满后开仓规则（自己的同向仓位还在）也不算成立，排在最下面的通知规则开始成立", async () => {
      const rpc = rpcHarness(syntheticArchive(flat(100_000, 7)));
      const result = await backtest(rpc, { name: "Default add limit", definition: definition() });
      expect(result.fills.map(({ time, size }) => [time, size])).toEqual([
        [barTime(1), "0.002"],
        [barTime(2), "0.001"],
        [barTime(3), "0.001"],
        [barTime(4), "0.001"],
      ]);
      // 第 4 根收盘起加满了：通知规则成立（每根一条）
      expect(result.notifications?.map(({ time }) => time)).toEqual([
        barTime(5),
        barTime(6),
        barTime(7),
      ]);
    });

    it("参数化：引用参数（默认 2），运行配置改成 1 就只加 1 次", async () => {
      const rpc = rpcHarness(syntheticArchive(flat(100_000, 7)));
      const content = { name: "Add limit parameter", definition: definition(parameter("maxAdds")) };
      expect(addFills((await backtest(rpc, content)).fills)).toBe(2);
      expect(addFills((await backtest(rpc, content, { params: { "Max adds": 1 } })).fills)).toBe(1);
    });
  });

  it("组里有加仓时，开仓规则排在加仓上面也不会在持仓时压住它（自己的同向仓位还在就不算成立）", async () => {
    const rpc = rpcHarness(syntheticArchive(flat(100_000, 4)));
    const alwaysTrue = compare("lt", close, 200_000);
    const result = await backtest(rpc, {
      name: "Open above add",
      definition: {
        schemaVersion: 1,
        parameters: levels(200_000),
        observations: [{ id: "close", kind: "price", field: "close" }],
        rules: {
          entryExit: [
            {
              id: "open",
              condition: alwaysTrue,
              action: {
                kind: "open",
                entryId: "L",
                direction: "long",
                size: { kind: "fixed", value: 0.002 },
              },
            },
            {
              id: "add",
              condition: alwaysTrue,
              action: { kind: "add", entryId: "L", size: { kind: "fixed", value: 0.001 } },
            },
          ],
        },
      },
    });
    expect(result.fills.map(({ time, size }) => [time, size])).toEqual([
      [barTime(1), "0.002"],
      [barTime(2), "0.001"],
      [barTime(3), "0.001"],
    ]);
  });

  it("按风险加仓：止损取这笔仓位当前生效的止损（含同一根离场单管理规则刚挪过的）", async () => {
    // 第 0 根开多 0.01（止损 5% → 95000），按 100050 成交。第 2 根收盘 104000：浮盈 3.95%，管理规则把止损移到保本 100050；
    // 同一根加仓规则按风险 1% 加仓。第 3 根开盘按 104052 成交，权益 = 现金 9999.049525 + 浮盈 40.02 = 10039.069525，
    // 数量 = 100.39069525 ÷ (104000 − 100050) = 0.0254154… 截到 0.02541（按原止损 95000 算会是 0.01115）。
    const rpc = rpcHarness(
      syntheticArchive([
        [100_000, 100_000, 100_000, 100_000],
        [100_000, 100_000, 100_000, 100_000],
        [100_000, 104_000, 100_000, 104_000],
        [104_000, 104_000, 104_000, 104_000],
      ]),
    );
    const result = await backtest(rpc, {
      name: "Risk add",
      definition: {
        schemaVersion: 1,
        parameters: levels(100_500, 103_000, 3),
        observations: [
          { id: "close", kind: "price", field: "close" },
          { id: "gain", kind: "gainSinceEntry" },
        ],
        rules: {
          entryExit: [
            {
              id: "add",
              condition: crossing("above", close, 103_000),
              action: { kind: "add", entryId: "L", size: { kind: "risk", value: 1 } },
            },
            {
              id: "open",
              condition: compare("lt", close, 100_500),
              action: {
                kind: "open",
                entryId: "L",
                direction: "long",
                size: { kind: "fixed", value: 0.01 },
                exit: { id: "L-exit", stopLoss: percent(5) },
              },
            },
          ],
          exitManagement: [
            {
              id: "breakeven",
              condition: compare("gte", gain, 3),
              action: { kind: "moveStop", to: { kind: "breakeven" } },
            },
          ],
        },
      },
    });
    expect(result.fills.map(({ time, size, price }) => [time, size, price])).toEqual([
      [barTime(1), "0.01", "100050"],
      [barTime(3), "0.02541", "104052"],
    ]);
  });

  it("按风险加仓：同一次求值先撤掉、再按同 id 重挂的止损照样生效（按意图顺序处理）", async () => {
    // 第 1 根开多 0.01（止损 95000）。第 2 根先撤 X、再按同 id 挂 99000，同一次求值按风险 1% 加仓：距离 = 100000 − 99000，
    // 权益 9999.049525 → 9999.049525 ÷ 1000 = 9.999… 截到 0.09999（撤单不能把重挂的止损也丢掉）。
    const rpc = rpcHarness(syntheticArchive(flat(100_000, 4)));
    const result = await backtest(rpc, {
      name: "Risk add after re-declared stop",
      source: `state.n = (state.n ?? 0) + 1;
if (state.n === 1) {
  strategy.entry("L", "long", { qty: 0.01, qty_type: "fixed" });
  strategy.exit("X", "L", { stop: 95000 });
}
if (state.n === 2) {
  strategy.cancel("X");
  strategy.exit("X", "L", { stop: 99000 });
  strategy.add("L", { qty: 1, qty_type: "risk" });
}
`,
    });
    expect(result.skippedOrders).toEqual([]);
    expect(result.fills.map(({ time, size }) => [time, size])).toEqual([
      [barTime(1), "0.01"],
      [barTime(2), "0.09999"],
    ]);
  });

  it("按风险加仓时仓位上没有止损：跳过并记 invalid_risk_stop", async () => {
    const rpc = rpcHarness(syntheticArchive(flat(100_000, 3)));
    const result = await backtest(rpc, {
      name: "Risk add without stop",
      source: `state.n = (state.n ?? 0) + 1;
if (state.n === 1) strategy.entry("L", "long", { qty: 0.01, qty_type: "fixed" });
if (state.n === 2) strategy.add("L", { qty: 1, qty_type: "risk" });
`,
    });
    expect(result.skippedOrders).toEqual([
      { time: barTime(2), orderId: "L", reason: "invalid_risk_stop" },
    ]);
  });
});

describe("加仓不重置已调整的离场单，整仓离场单管加仓后的全部数量", () => {
  const definition = (management: object) => ({
    schemaVersion: 1,
    parameters: levels(100_500, 103_000, 99_800, 3, -100),
    observations: [
      { id: "close", kind: "price", field: "close" },
      { id: "gain", kind: "gainSinceEntry" },
    ],
    rules: {
      entryExit: [
        {
          id: "add-on-breakout",
          condition: crossing("above", close, 103_000),
          action: { kind: "add", entryId: "L", size: { kind: "fixed", value: 0.01 } },
        },
        {
          id: "add-on-dip",
          condition: crossing("below", close, 99_800),
          action: { kind: "add", entryId: "L", size: { kind: "fixed", value: 0.01 } },
        },
        {
          id: "open",
          condition: compare("lt", close, 100_500),
          action: {
            kind: "open",
            entryId: "L",
            direction: "long",
            size: { kind: "fixed", value: 0.01 },
            exit: { id: "L-exit", stopLoss: percent(5) },
          },
        },
      ],
      exitManagement: [management],
    },
  });

  it("保本价跟随新均价：加仓前移到 100050，加仓后均价 102051、浮盈再到 3% 时收紧到 102051，止损平掉 0.02", async () => {
    const rpc = rpcHarness(
      syntheticArchive([
        [100_000, 100_000, 100_000, 100_000],
        [100_000, 100_000, 100_000, 100_000],
        // 浮盈 3.95%：止损移到保本 100050；突破 103000 加仓
        [100_000, 104_000, 100_000, 104_000],
        // 加仓按 104052 成交，均价 102051；浮盈 1.42%，保本规则不成立，止损停在 100050（开仓动作被守卫挡住，不会放回 95000）
        [104_000, 104_000, 103_000, 103_500],
        // 浮盈 3.87%：保本移到新均价 102051
        [103_000, 106_000, 103_000, 106_000],
        // 跌破 102051：整仓 0.02 按 102051 × (1 − 5 bp) = 101999.97 向下取整 = 101999 止损
        [106_000, 106_000, 101_000, 101_500],
      ]),
    );
    const result = await backtest(rpc, {
      name: "Breakeven follows the average",
      definition: definition({
        id: "breakeven",
        condition: compare("gte", gain, 3),
        action: { kind: "moveStop", to: { kind: "breakeven" } },
      }),
    });
    expect(
      result.fills.map(({ time, action, size, price, trigger }) => [
        time,
        action,
        size,
        price,
        trigger,
      ]),
    ).toEqual([
      [barTime(1), "open", "0.01", "100050", "market"],
      [barTime(3), "open", "0.01", "104052", "market"],
      [barTime(5), "close", "0.02", "101999", "stop"],
    ]);
    expect(result.trades).toMatchObject([
      { size: "0.02", entryPrice: "102051", exitTrigger: "stop" },
    ]);
  });

  it("止损只收紧：止损已收紧到均价下方 1%（99049.5），向下加仓后均价降到 99800，按新均价算的 98802 更松，不挪", async () => {
    const rpc = rpcHarness(
      syntheticArchive([
        [100_000, 100_000, 100_000, 100_000],
        // 开多 100050；管理规则把止损从 95000 收紧到 100050 × 99% = 99049.5
        [100_000, 100_000, 100_000, 100_000],
        // 下穿 99800：加仓
        [100_000, 100_000, 99_500, 99_500],
        // 加仓按 99550 成交，均价 99800；按新均价算的止损 98802 比 99049.5 松，忽略
        [99_500, 99_500, 99_300, 99_400],
        // 跌到 99000：触到 99049（取整后），整仓 0.02 止损；若止损被放回 98802 这根不会离场
        [99_400, 99_400, 99_000, 99_000],
      ]),
    );
    const result = await backtest(rpc, {
      name: "Stop only tightens after adding",
      definition: definition({
        id: "tighten",
        condition: compare("gte", gain, -100),
        action: { kind: "moveStop", to: { kind: "percent", side: "loss", value: 1 } },
      }),
    });
    expect(
      result.fills.map(({ time, action, size, price, trigger }) => [
        time,
        action,
        size,
        price,
        trigger,
      ]),
    ).toEqual([
      [barTime(1), "open", "0.01", "100050", "market"],
      [barTime(3), "open", "0.01", "99550", "market"],
      [barTime(4), "close", "0.02", "98999", "stop"],
    ]);
  });
});

describe("加仓 / 减仓的定义校验", () => {
  it("一次报全：减仓百分比越界、参数默认值越界、指向不存在的开仓、按风险加仓而开仓没止损、加仓缺数量", async () => {
    const rpc = rpcHarness();
    const open = (entryId: string, exit?: object) => ({
      kind: "open",
      entryId,
      direction: "long",
      ...(exit === undefined ? {} : { exit }),
    });
    const rule = (id: string, action: object) => ({
      id,
      condition: compare("lt", close, 1),
      action,
    });
    const saved = await rpc.saveStrategyVersion({
      ownerId: "owner",
      request: {
        name: "Invalid scaling",
        definition: {
          schemaVersion: 1,
          parameters: [{ id: "trim", title: "Trim %", kind: "float", defval: 150 }, ...levels(1)],
          observations: [{ id: "close", kind: "price", field: "close" }],
          rules: {
            entryExit: [
              rule("zero", { kind: "reduce", entryId: "A", percent: 0 }),
              rule("over", { kind: "reduce", entryId: "A", percent: 120 }),
              rule("param", { kind: "reduce", entryId: "A", percent: parameter("trim") }),
              rule("whole", { kind: "reduce", entryId: "A", percent: 100 }),
              rule("unknown", { kind: "add", entryId: "nope", size: { kind: "fixed", value: 1 } }),
              rule("risk", { kind: "add", entryId: "A", size: { kind: "risk", value: 1 } }),
              rule("risk-ok", { kind: "add", entryId: "B", size: { kind: "risk", value: 1 } }),
              rule("no-size", { kind: "add", entryId: "A" }),
              rule("max-adds", {
                kind: "add",
                entryId: "A",
                size: { kind: "fixed", value: 1 },
                maxAdds: 0,
              }),
              rule("open-a", open("A")),
              rule("open-b", open("B", { id: "B-exit", stopLoss: percent(2) })),
            ],
          },
        },
      },
    });
    if (saved.ok || saved.error !== "invalid_definition") throw new Error(JSON.stringify(saved));
    const at = (index: number, ...rest: string[]) => [
      "rules",
      "entryExit",
      index,
      "action",
      ...rest,
    ];
    const percentRange = "Use a percentage greater than 0 and at most 100";
    expect(
      saved.issues.map(({ code, path, ruleId, message }) => ({ code, path, ruleId, message })),
    ).toEqual([
      {
        code: "invalid_type",
        path: at(7, "size"),
        ruleId: "no-size",
        message: "Invalid input: expected object, received undefined",
      },
      { code: "invalid_value", path: at(0, "percent"), ruleId: "zero", message: percentRange },
      { code: "invalid_value", path: at(1, "percent"), ruleId: "over", message: percentRange },
      {
        code: "invalid_parameter",
        path: at(2, "percent"),
        ruleId: "param",
        message:
          'Parameter "Trim %" has an out-of-range default. Use a percentage between 0.01 and 100',
      },
      {
        code: "unknown_entry",
        path: at(4, "entryId"),
        ruleId: "unknown",
        message: 'No open action uses entry ID "nope"',
      },
      {
        code: "risk_requires_stop_loss",
        path: at(5, "size", "kind"),
        ruleId: "risk",
        message:
          'Risk sizing adds against the position\'s stop loss; give the open action for "A" an exit.stopLoss',
      },
      {
        code: "invalid_value",
        path: at(8, "maxAdds"),
        ruleId: "max-adds",
        message: "Use an integer between 1 and 100",
      },
    ]);
  });
});

describe("写法指南", () => {
  it("加减仓示例照指南插进结构化示例后可直接保存并完成回测，加仓与减仓都发生", async () => {
    const rpc = rpcHarness();
    const guide = await rpc.guide({});
    expect(guide.text).toContain(JSON.stringify(SCALING_EXAMPLE, null, 2));
    expect(guide.text).toContain("strategy.add(");
    expect(guide.text).toContain("qty_percent");
    const { parameters, rules } = STRUCTURED_STRATEGY_EXAMPLE;
    const buyDip = rules.entryExit.findIndex((rule) => rule.id === "buy-dip");
    const result = await backtest(rpc, {
      name: "Guide example with scaling",
      definition: {
        ...STRUCTURED_STRATEGY_EXAMPLE,
        parameters: [...parameters, ...SCALING_EXAMPLE.parameters],
        rules: {
          entryExit: [
            ...rules.entryExit.slice(0, buyDip),
            ...SCALING_EXAMPLE.entryExit,
            ...rules.entryExit.slice(buyDip),
          ],
        },
      },
    });
    const reasons = new Set(result.fills.map((fill) => fill.reason));
    expect(reasons.has("Average down")).toBe(true);
    expect(reasons.has("Take half off")).toBe(true);
  });
});
