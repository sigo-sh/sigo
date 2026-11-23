import { DatabaseSync } from "node:sqlite";
import { runInThisContext } from "node:vm";

import { describe, expect, it } from "vitest";

import { EXIT_MANAGEMENT_EXAMPLE } from "../domain/guide/exitManagementGuide";
import { STRUCTURED_STRATEGY_EXAMPLE } from "../domain/guide/structuredStrategyGuide";
import { TIMEFRAME_MS } from "../domain/value-objects/timeframe";
import { archiveKeys } from "../infrastructure/archive/chunkFormat";
import { SAMPLE_ARCHIVE_RANGE, SAMPLE_CHUNKS } from "../infrastructure/archive/sampleArchive";
import { createInProcessStrategyRpc } from "../testing/inProcessStrategyRpc";

// 离场单管理规则组 + 调整离场单（SIG-199，spec §14.3 / §14.4）：主 seam = 策略 RPC + 进程内替身（真校验、真引擎）。
// 只看保存结果、校验问题与回测成交；不看编译产物的文本。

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

async function backtest(
  rpc: Rpc,
  content: Parameters<Rpc["saveStrategyVersion"]>[0]["request"],
  params: Record<string, number> = {},
) {
  const saved = await rpc.saveStrategyVersion({ ownerId: "owner", request: content });
  if (!saved.ok) throw new Error(JSON.stringify(saved));
  const result = await rpc.runStrategyBacktest({
    ownerId: "owner",
    request: {
      versionId: saved.version.id,
      config: { coin: "BTC", interval: "4h", leverage: 2, params },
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

const close = { kind: "observation", id: "close" } as const;
const gain = { kind: "observation", id: "gain" } as const;
const rsi = { kind: "observation", id: "rsi" } as const;
const parameter = (id: string) => ({ kind: "parameter", id }) as const;
const percent = (value: number | ReturnType<typeof parameter>) =>
  ({ kind: "percent", value }) as const;
const atLeast = (left: typeof gain | typeof rsi | typeof close, id: string) =>
  ({ kind: "compare", op: "gte", left, right: parameter(id) }) as const;

describe("两组规则各取第一条、同一根都执行", () => {
  // 第 0 根收盘开多（止损 5%）；第 2 根收盘浮盈 ≥ 3%：进出场组挂一张高 2% 的限价空单，离场单管理组把多单止损移到保本。
  // 第 3 根回踩到保本价下方，多单按保本止损离场；第 4 根冲过限价，空单成交。
  const bars = [
    [9990, 9990, 9990, 9990],
    [9990, 10100, 9990, 10100],
    [10100, 10400, 10100, 10400],
    [10400, 10400, 9900, 10300],
    [10300, 10700, 10300, 10650],
    [10650, 10650, 10650, 10650],
  ] as const;
  const definition = {
    schemaVersion: 1,
    parameters: [
      { id: "trigger", title: "Gain trigger", kind: "float", defval: 3 },
      { id: "dip", title: "Buy below", kind: "float", defval: 9995 },
    ],
    observations: [
      { id: "close", kind: "price", field: "close" },
      { id: "gain", label: "Gain since entry", kind: "gainSinceEntry" },
    ],
    rules: {
      entryExit: [
        {
          id: "fade-rally",
          condition: atLeast(gain, "trigger"),
          action: {
            kind: "open",
            direction: "short",
            entryId: "S",
            limitPrice: percent(2),
            reason: "Fade the rally",
          },
        },
        {
          id: "buy-dip",
          condition: { kind: "compare", op: "lt", left: close, right: parameter("dip") },
          action: {
            kind: "open",
            direction: "long",
            entryId: "L",
            exit: { id: "L-exit", stopLoss: percent(5), reason: "Stop loss" },
          },
        },
      ],
    },
  };

  it("同一根「止损移到保本」与进出场规则都成立：多单按保本止损离场，限价空单之后照常成交", async () => {
    const rpc = rpcHarness(syntheticArchive(bars));
    const result = await backtest(rpc, {
      name: "Both groups",
      definition: {
        ...definition,
        rules: {
          ...definition.rules,
          exitManagement: [
            {
              id: "lock-in",
              name: "Lock in gains",
              condition: atLeast(gain, "trigger"),
              action: { kind: "moveStop", to: { kind: "breakeven" } },
            },
          ],
        },
      },
    });
    expect(result.fills).toEqual([
      expect.objectContaining({ time: barTime(1), action: "open", orderId: "L", price: "9995" }),
      // 原止损 9490.5 碰不到；移到保本（持仓均价 9995）后第 3 根回踩触发，成交价另扣滑点；离场单沿用自己的原因
      expect.objectContaining({
        time: barTime(3),
        action: "close",
        orderId: "L-exit",
        trigger: "stop",
        reason: "Stop loss",
        price: "9990",
      }),
      expect.objectContaining({
        time: barTime(4),
        action: "open",
        orderId: "S",
        trigger: "limit",
        price: "10608",
        reason: "Fade the rally",
      }),
    ]);
  });

  it("对照：没有离场单管理组时多单不离场，限价空单成交时反手平掉它", async () => {
    const rpc = rpcHarness(syntheticArchive(bars));
    const result = await backtest(rpc, { name: "Entry rules only", definition });
    expect(result.fills.some((fill) => fill.trigger === "stop")).toBe(false);
    expect(result.fills).toEqual([
      expect.objectContaining({ time: barTime(1), action: "open", orderId: "L" }),
      expect.objectContaining({
        time: barTime(4),
        action: "close",
        orderId: "S",
        trigger: "limit",
      }),
      expect.objectContaining({ time: barTime(4), action: "open", orderId: "S", trigger: "limit" }),
    ]);
  });
});

describe("开仓规则持续成立", () => {
  it("挪过的止损不被开仓规则放回原位：浮盈回落、管理规则不再成立后仍按保本离场", async () => {
    const rpc = rpcHarness(
      syntheticArchive([
        [100, 100, 100, 100],
        [100, 104, 100, 104],
        [104, 104, 101, 101],
        [101, 101, 99, 100],
        [100, 100, 100, 100],
      ]),
    );
    const result = await backtest(rpc, {
      name: "Always long",
      definition: {
        schemaVersion: 1,
        parameters: [
          { id: "ceiling", title: "Buy below", kind: "float", defval: 1000 },
          { id: "trigger", title: "Gain trigger", kind: "float", defval: 3 },
        ],
        observations: [
          { id: "close", kind: "price", field: "close" },
          { id: "gain", kind: "gainSinceEntry" },
        ],
        rules: {
          entryExit: [
            {
              id: "always-long",
              condition: { kind: "compare", op: "lt", left: close, right: parameter("ceiling") },
              action: {
                kind: "open",
                direction: "long",
                entryId: "L",
                exit: { id: "L-exit", stopLoss: percent(5) },
              },
            },
          ],
          exitManagement: [
            {
              id: "breakeven",
              condition: atLeast(gain, "trigger"),
              action: { kind: "moveStop", to: { kind: "breakeven" } },
            },
          ],
        },
      },
    });
    // 第 1 根浮盈 ≈ 4% 移到保本（均价 100.1）；第 2 根回落到 ≈ 0.9%，开仓规则仍成立；第 3 根低点 99 碰到保本止损
    expect(result.fills.filter((fill) => fill.action === "close")).toEqual([
      expect.objectContaining({ time: barTime(3), orderId: "L-exit", trigger: "stop" }),
    ]);
  });
});

describe("开仓守卫只挡同方向", () => {
  it("多空共用一个 entry id：加一条永不成立的管理规则后照样反手，成交与不加时相同", async () => {
    const rpc = rpcHarness();
    const definition = {
      schemaVersion: 1,
      parameters: [
        { id: "up", title: "Long above", kind: "float", defval: 98_000 },
        { id: "down", title: "Short below", kind: "float", defval: 96_000 },
        { id: "never", title: "Never", kind: "float", defval: 1_000 },
      ],
      observations: [
        { id: "close", kind: "price", field: "close" },
        { id: "gain", kind: "gainSinceEntry" },
      ],
      rules: {
        entryExit: [
          {
            id: "long",
            condition: { kind: "compare", op: "gt", left: close, right: parameter("up") },
            action: {
              kind: "open",
              direction: "long",
              entryId: "pos",
              exit: { id: "pos-exit", stopLoss: percent(20) },
            },
          },
          {
            id: "short",
            condition: { kind: "compare", op: "lt", left: close, right: parameter("down") },
            action: {
              kind: "open",
              direction: "short",
              entryId: "pos",
              exit: { id: "pos-exit", stopLoss: percent(20) },
            },
          },
        ],
      },
    };
    const plain = await backtest(rpc, { name: "Plain", definition });
    const managed = await backtest(rpc, {
      name: "Managed",
      definition: {
        ...definition,
        rules: {
          ...definition.rules,
          exitManagement: [
            {
              id: "never",
              condition: atLeast(gain, "never"),
              action: { kind: "moveStop", to: { kind: "breakeven" } },
            },
          ],
        },
      },
    });
    // 持仓时反方向的开仓规则成立：同一根开盘先平掉（单号 pos）再反手开仓
    const reversal = plain.fills.find(
      (fill) => fill.action === "close" && fill.orderId === "pos" && fill.trigger === "market",
    );
    expect(reversal).toBeDefined();
    expect(plain.fills).toContainEqual(
      expect.objectContaining({ time: reversal!.time, action: "open", orderId: "pos" }),
    );
    expect(JSON.stringify(managed.fills)).toBe(JSON.stringify(plain.fills));
    expect(JSON.stringify(managed.trades)).toBe(JSON.stringify(plain.trades));
  });
});

describe("strategy.adjust_exits（DSL 6）", () => {
  // `n` = 第几根（从 0 起）
  const counted = (body: string) => `const n = typeof state.n === "number" ? state.n + 1 : 0;
state.n = n;
${body}`;

  it("止损只收紧、按收盘价会立即触发的价位不动", async () => {
    const rpc = rpcHarness(
      syntheticArchive([
        [100, 100, 100, 100],
        [100, 105, 100, 105],
        [105, 110, 104, 110],
        [110, 112, 96, 100],
        [100, 100, 94, 95],
      ]),
    );
    const result = await backtest(rpc, {
      name: "Ratchet",
      source: counted(`
if (n === 0) {
  strategy.entry("L", "long");
  strategy.exit("X", "L", { stop: 90, limit: 130, reason: "Initial" });
}
if (n === 1) strategy.adjust_exits({ stop: 95 });
if (n === 2) {
  strategy.adjust_exits({ stop: 92 });
  strategy.adjust_exits({ stop: 115 });
  strategy.adjust_exits({ limit: 108 });
}
`),
    });
    const exit = result.fills.find((fill) => fill.action === "close");
    // 止损停在 95：挪到会立即触发的 115 会在第 3 根按开盘价离场，止盈挪到 108 会在第 3 根冲高时离场，放回 92 则第 4 根低点
    // 94 碰不到。成交价 = 95 扣 5 bp 滑点后向下取到 tick
    expect(exit).toMatchObject({
      time: barTime(4),
      orderId: "X",
      trigger: "stop",
      reason: "Initial",
      price: "94.9",
    });
  });

  it("只改给出的价位：止盈与追踪照旧；本根先挂上的离场单也一起改；空仓与没有离场单的仓位不受影响", async () => {
    const rpc = rpcHarness(
      syntheticArchive([
        [100, 100, 100, 100],
        [100, 101, 100, 101],
        [101, 121, 99.5, 120],
        [120, 120, 120, 120],
      ]),
    );
    const result = await backtest(rpc, {
      name: "Keep the rest",
      source: counted(`
if (n === 0) {
  strategy.adjust_exits({ stop: 50 });
  strategy.entry("L", "long");
}
if (n === 1) {
  strategy.exit("X", "L", { stop: 90, limit: 120, reason: "Bracket" });
  strategy.adjust_exits({ stop: 99 });
}
`),
    });
    // 止损挪到 99 之后第 2 根低点 99.5 不触发；止盈 120 保留，冲到 121 时按止盈离场
    expect(result.fills.filter((fill) => fill.action === "close")).toEqual([
      expect.objectContaining({
        time: barTime(2),
        orderId: "X",
        trigger: "take_profit",
        reason: "Bracket",
      }),
    ]);

    const bare = await backtest(rpc, {
      name: "No exits",
      source: counted(`
if (n === 0) strategy.entry("L", "long");
if (n === 1) strategy.adjust_exits({ stop: 100.5 });
`),
    });
    expect(bare.fills.filter((fill) => fill.action === "close")).toEqual([]);
  });

  it("本根先撤掉或改挂到别的 entry 的离场单不再被调整", async () => {
    const rpc = rpcHarness(
      syntheticArchive([
        [100, 100, 100, 100],
        [100, 101, 100, 101],
        [101, 101, 95, 96],
        [96, 96, 96, 96],
      ]),
    );
    const result = await backtest(rpc, {
      name: "Cancelled and re-pointed",
      source: counted(`
if (n === 0) {
  strategy.entry("L", "long");
  strategy.exit("X", "L", { stop: 90 });
  strategy.exit("Z", "L", { limit: 130 });
}
if (n === 1) {
  strategy.cancel("X");
  strategy.exit("Z", "M", { limit: 130 });
  strategy.adjust_exits({ stop: 99 });
}
`),
    });
    // 两张离场单都已不在这笔仓位上：止损 99 没有挂上，第 2 根跌到 95 也不离场
    expect(result.fills.filter((fill) => fill.action === "close")).toEqual([]);
  });

  it("挪止损不重置追踪止损的极值", async () => {
    const rpc = rpcHarness(
      syntheticArchive([
        [100, 100, 100, 100],
        [100, 120, 100, 118],
        [118, 118, 114, 116],
        [116, 116, 116, 116],
      ]),
    );
    const result = await backtest(rpc, {
      name: "Keep trailing extreme",
      source: counted(`
if (n === 0) {
  strategy.entry("L", "long");
  strategy.exit("X", "L", { trail_offset: 5 });
}
if (n === 1) strategy.adjust_exits({ stop: 101 });
`),
    });
    // 第 1 根把极值推到 120（追踪止损 115）；按收盘 118 重算会是 113，第 2 根低点 114 就碰不到
    expect(result.fills.filter((fill) => fill.action === "close")).toEqual([
      expect.objectContaining({ time: barTime(2), orderId: "X", trigger: "trailing_stop" }),
    ]);
  });

  it("调整出来的价位只属于这笔仓位：平仓后同 entry 重开不再带着它；普通 strategy.exit 照旧重新生效", async () => {
    const rpc = rpcHarness(
      syntheticArchive([
        [100, 100, 100, 100],
        [100, 101, 100, 101],
        [101, 101, 100.5, 101],
        [101, 101, 100.5, 100.8],
        [100.8, 101, 100.5, 101],
        [101, 101, 95, 96],
        [96, 96, 96, 96],
      ]),
    );
    const reopen = (onBar1: string) =>
      counted(`
if (n === 0) {
  strategy.entry("L", "long");
  strategy.exit("X", "L", { stop: 90 });
}
if (n === 1) ${onBar1}
if (n === 2) strategy.close("L");
if (n === 3) strategy.entry("L", "long");
`);
    const adjusted = await backtest(rpc, {
      name: "Adjusted",
      source: reopen("strategy.adjust_exits({ stop: 99 });"),
    });
    // 第 4 根重开没有再挂离场单：第 5 根跌到 95 不离场
    expect(adjusted.fills.filter((fill) => fill.orderId === "X")).toEqual([]);

    const declared = await backtest(rpc, {
      name: "Declared",
      source: reopen('strategy.exit("X", "L", { stop: 99 });'),
    });
    // 普通声明平仓后暂停、重开按原价位重新生效（既有行为）
    expect(declared.fills.filter((fill) => fill.orderId === "X")).toEqual([
      expect.objectContaining({ time: barTime(5), action: "close", trigger: "stop" }),
    ]);
  });

  it("参数不合法时这根求值报错", async () => {
    const rpc = rpcHarness();
    const saved = await rpc.saveStrategyVersion({
      ownerId: "owner",
      request: {
        name: "Bad adjust",
        source: "strategy.adjust_exits({ reason: 'nothing to move' });",
      },
    });
    if (!saved.ok) throw new Error(JSON.stringify(saved));
    const result = await rpc.runStrategyBacktest({
      ownerId: "owner",
      request: {
        versionId: saved.version.id,
        config: { coin: "BTC", interval: "4h", leverage: 2, params: {} },
        lookback: { amount: 1, unit: "years" },
      },
    });
    if (!result.ok) throw new Error(result.error);
    expect(result.backtest.outcome).toMatchObject({
      status: "failed",
      error: { code: "invalid_order", message: expect.stringContaining("stop or limit") },
    });
  });
});

describe("结构化离场单管理规则：空头按方向取有利 / 不利一侧", () => {
  // 第 0 根收盘开空（止损 5%、止盈 10%），第 1 根开盘按 99.9 成交（卖出扣滑点、向下取 tick）
  const definition = {
    schemaVersion: 1,
    parameters: [
      { id: "ceiling", title: "Short below", kind: "float", defval: 1000 },
      { id: "lock", title: "Lock trigger", kind: "float", defval: 2 },
      { id: "pain", title: "Pain", kind: "float", defval: -1 },
    ],
    observations: [
      { id: "close", kind: "price", field: "close" },
      { id: "gain", kind: "gainSinceEntry" },
    ],
    rules: {
      entryExit: [
        {
          id: "short",
          condition: { kind: "compare", op: "lt", left: close, right: parameter("ceiling") },
          action: {
            kind: "open",
            direction: "short",
            entryId: "S",
            exit: { id: "S-exit", stopLoss: percent(5), takeProfit: percent(10) },
          },
        },
      ],
      exitManagement: [
        {
          id: "lock-in",
          condition: atLeast(gain, "lock"),
          action: { kind: "moveStop", to: { kind: "percent", side: "profit", value: 1 } },
        },
        {
          id: "smaller-target",
          condition: { kind: "compare", op: "lte", left: gain, right: parameter("pain") },
          action: { kind: "moveTakeProfit", to: percent(2) },
        },
      ],
    },
  };

  it("浮盈 ≥ 2%：止损移到均价下方 1%（98.901 → 向上取 99），反弹碰到即离场", async () => {
    const rpc = rpcHarness(
      syntheticArchive([
        [100, 100, 100, 100],
        [100, 100, 97, 97],
        [97, 99.5, 96, 98],
      ]),
    );
    const result = await backtest(rpc, { name: "Short lock", definition });
    expect(result.fills.filter((fill) => fill.action === "close")).toEqual([
      expect.objectContaining({
        time: barTime(2),
        orderId: "S-exit",
        trigger: "stop",
        price: "99.1",
      }),
    ]);
  });

  it("浮亏 ≥ 1%：止盈改到均价下方 2%（97.902 → 向上取 98），回落碰到即离场", async () => {
    const rpc = rpcHarness(
      syntheticArchive([
        [100, 100, 100, 100],
        [100, 101, 100, 101],
        [101, 101, 97.5, 98.5],
      ]),
    );
    const result = await backtest(rpc, { name: "Short target", definition });
    expect(result.fills.filter((fill) => fill.action === "close")).toEqual([
      expect.objectContaining({
        time: barTime(2),
        orderId: "S-exit",
        trigger: "take_profit",
        price: "98.1",
      }),
    ]);
  });
});

describe("结构化离场单管理规则 = 手写 adjust_exits", () => {
  it("移到保本、锁利、收紧亏损侧止损、改止盈：报告、权益曲线与成交逐字节一致", async () => {
    const rpc = rpcHarness();
    const definition = {
      schemaVersion: 1,
      parameters: [
        { id: "period", title: "RSI period", kind: "int", defval: 14 },
        { id: "buy", title: "Buy below", kind: "float", defval: 40 },
        { id: "sell", title: "Sell above", kind: "float", defval: 60 },
        { id: "lock", title: "Lock trigger", kind: "float", defval: 3 },
        { id: "lockAt", title: "Lock at", kind: "float", defval: 1.5 },
        { id: "even", title: "Breakeven trigger", kind: "float", defval: 1.5 },
        { id: "tighten", title: "Tighten trigger", kind: "float", defval: 0.5 },
        { id: "pain", title: "Pain", kind: "float", defval: -1.5 },
      ],
      observations: [
        { id: "close", kind: "price", field: "close" },
        {
          id: "rsi",
          kind: "indicator",
          indicator: "rsi",
          source: close,
          length: parameter("period"),
        },
        { id: "gain", kind: "gainSinceEntry" },
      ],
      rules: {
        entryExit: [
          {
            id: "long",
            condition: { kind: "compare", op: "lt", left: rsi, right: parameter("buy") },
            action: {
              kind: "open",
              direction: "long",
              entryId: "L",
              size: { kind: "percent_of_equity", value: 50 },
              exit: { id: "L-exit", stopLoss: percent(3), takeProfit: percent(6) },
            },
          },
          {
            id: "short",
            condition: { kind: "compare", op: "gt", left: rsi, right: parameter("sell") },
            action: {
              kind: "open",
              direction: "short",
              entryId: "S",
              size: { kind: "percent_of_equity", value: 50 },
              exit: { id: "S-exit", stopLoss: percent(3), takeProfit: percent(6) },
            },
          },
        ],
        exitManagement: [
          {
            id: "lock-in",
            condition: atLeast(gain, "lock"),
            action: {
              kind: "moveStop",
              to: { kind: "percent", side: "profit", value: parameter("lockAt") },
            },
          },
          {
            id: "breakeven",
            condition: atLeast(gain, "even"),
            action: { kind: "moveStop", to: { kind: "breakeven" } },
          },
          {
            id: "tighten",
            condition: atLeast(gain, "tighten"),
            action: {
              kind: "moveStop",
              to: { kind: "percent", side: "loss", value: 1 },
            },
          },
          {
            id: "smaller-target",
            condition: { kind: "compare", op: "lte", left: gain, right: parameter("pain") },
            action: { kind: "moveTakeProfit", to: percent(1) },
          },
        ],
      },
    };

    const source = `
const period = input.int("RSI period", 14, { minval: 1, maxval: 5000 });
const buyBelow = input.float("Buy below", 40);
const sellAbove = input.float("Sell above", 60);
const lockTrigger = input.float("Lock trigger", 3);
const lockAt = input.float("Lock at", 1.5, { minval: 0.01, maxval: 99.99 });
const breakevenTrigger = input.float("Breakeven trigger", 1.5);
const tightenTrigger = input.float("Tighten trigger", 0.5);
const pain = input.float("Pain", -1.5);

const price = close.at(0);
const currentRsi = ta.rsi(close, period);
const side = Math.sign(strategy.position_size);
const average = strategy.position_avg_price;
const gain = side === 0 ? NaN : (price / average - 1) * side * 100;

// 有离场单管理时，开仓规则在自己开出的同方向仓位还在时不再重挂离场单（否则会把挪过的止损放回去）
if (currentRsi < buyBelow) {
  if (!(strategy.position_entry_id === "L" && strategy.position_size > 0)) {
    const base = strategy.position_size > 0 ? average : price;
    strategy.entry("L", "long", { qty: 50, qty_type: "percent_of_equity" });
    strategy.exit("L-exit", "L", { stop: base * (1 - 3 / 100), limit: base * (1 + 6 / 100) });
  }
} else if (currentRsi > sellAbove) {
  if (!(strategy.position_entry_id === "S" && strategy.position_size < 0)) {
    const base = strategy.position_size < 0 ? average : price;
    strategy.entry("S", "short", { qty: 50, qty_type: "percent_of_equity" });
    strategy.exit("S-exit", "S", { stop: base * (1 + 3 / 100), limit: base * (1 - 6 / 100) });
  }
}
if (side !== 0) {
  if (gain >= lockTrigger) {
    strategy.adjust_exits({ stop: average * (1 + side * lockAt / 100) });
  } else if (gain >= breakevenTrigger) {
    strategy.adjust_exits({ stop: average });
  } else if (gain >= tightenTrigger) {
    strategy.adjust_exits({ stop: average * (1 - side * 1 / 100) });
  } else if (gain <= pain) {
    strategy.adjust_exits({ limit: average * (1 + side * 1 / 100) });
  }
}
`;

    const actual = await backtest(rpc, { name: "Rules", definition });
    const expected = await backtest(rpc, { name: "Code", source });
    expect(JSON.stringify(actual)).toBe(JSON.stringify(expected));
    // 离场单管理组确实改了成交：去掉它，多空两边的离场都不一样
    const untouched = await backtest(rpc, {
      name: "Entry rules only",
      definition: { ...definition, rules: { entryExit: definition.rules.entryExit } },
    });
    const exits = (fills: typeof actual.fills, orderId: string) =>
      JSON.stringify(fills.filter((fill) => fill.orderId === orderId));
    expect(exits(actual.fills, "L-exit")).not.toBe(exits(untouched.fills, "L-exit"));
    expect(exits(actual.fills, "S-exit")).not.toBe(exits(untouched.fills, "S-exit"));
  });
});

describe("保存与校验", () => {
  const base = {
    schemaVersion: 1,
    parameters: [{ id: "trigger", title: "Gain trigger", kind: "float", defval: 2 }],
    observations: [
      { id: "close", kind: "price", field: "close" },
      { id: "gain", label: "Gain since entry", kind: "gainSinceEntry" },
    ],
  };
  const open = {
    id: "open",
    condition: { kind: "compare", op: "gt", left: close, right: parameter("trigger") },
    action: {
      kind: "open",
      direction: "long",
      entryId: "L",
      exit: { id: "L-exit", stopLoss: percent(3) },
    },
  };

  it("按稳定 ID 存回离场单管理组；收益率可回看上一根；纯代码版本照旧", async () => {
    const rpc = rpcHarness();
    const definition = {
      ...base,
      rules: {
        entryExit: [open],
        exitManagement: [
          {
            id: "still-rising",
            name: "Still rising",
            condition: {
              kind: "and",
              conditions: [
                atLeast(gain, "trigger"),
                { kind: "compare", op: "gt", left: gain, right: { ...gain, barsAgo: 1 } },
              ],
            },
            action: { kind: "moveStop", to: { kind: "breakeven" } },
          },
          {
            id: "off",
            enabled: false,
            condition: atLeast(gain, "trigger"),
            action: { kind: "moveTakeProfit", to: percent(parameter("trigger")) },
          },
        ],
      },
    };
    const saved = await rpc.saveStrategyVersion({
      ownerId: "owner",
      request: { name: "Managed", definition },
    });
    if (!saved.ok) throw new Error(JSON.stringify(saved));
    expect(saved.version.definition).toEqual(definition);
    const detail = await rpc.getStrategy({
      ownerId: "owner",
      request: { scriptId: saved.script.id },
    });
    if (!detail.ok) throw new Error(detail.error);
    expect(detail.overview.version?.definition).toEqual(definition);
    const result = await backtest(rpc, { scriptId: saved.script.id, definition });
    expect(result.fills.length).toBeGreaterThan(0);
  });

  it("一次返回离场单管理规则里的多处错误：路径相对定义根、带 ruleId，不建策略", async () => {
    const rpc = rpcHarness();
    const result = await rpc.saveStrategyVersion({
      ownerId: "owner",
      request: {
        name: "Broken",
        definition: {
          ...base,
          parameters: [...base.parameters, { id: "far", title: "Far", kind: "float", defval: 150 }],
          rules: {
            entryExit: [open],
            exitManagement: [
              {
                id: "open",
                condition: { kind: "compare", op: "gt", left: rsi, right: parameter("trigger") },
                action: { kind: "moveStop", to: { kind: "percent", side: "profit", value: 100 } },
              },
              {
                id: "target",
                condition: atLeast(gain, "trigger"),
                action: { kind: "moveTakeProfit", to: percent(parameter("far")) },
              },
              {
                id: "wrong-group",
                condition: atLeast(gain, "trigger"),
                action: { kind: "close", entryId: "L" },
              },
              {
                id: "no-side",
                condition: atLeast(gain, "trigger"),
                action: { kind: "moveStop", to: { kind: "percent", value: 1 } },
              },
            ],
          },
        },
      },
    });
    expect(result).toMatchObject({
      ok: false,
      error: "invalid_definition",
      issues: expect.arrayContaining([
        expect.objectContaining({
          code: "duplicate_id",
          ruleId: "open",
          path: ["rules", "exitManagement", 0, "id"],
        }),
        expect.objectContaining({
          code: "unknown_observation",
          ruleId: "open",
          path: ["rules", "exitManagement", 0, "condition", "left", "id"],
        }),
        expect.objectContaining({
          code: "invalid_value",
          ruleId: "open",
          path: ["rules", "exitManagement", 0, "action", "to", "value"],
        }),
        expect.objectContaining({
          code: "invalid_parameter",
          ruleId: "target",
          path: ["rules", "exitManagement", 1, "action", "to", "value"],
        }),
        expect.objectContaining({
          ruleId: "wrong-group",
          path: expect.arrayContaining(["rules", "exitManagement", 2, "action"]),
        }),
        expect.objectContaining({
          ruleId: "no-side",
          path: expect.arrayContaining(["rules", "exitManagement", 3, "action", "to"]),
        }),
      ]),
    });
    expect(await rpc.listStrategies({ ownerId: "owner" })).toEqual([]);
  });
});

describe("写法指南", () => {
  it("离场单管理示例并进结构化示例后可直接保存并完成回测，且确实挪过止损", async () => {
    const rpc = rpcHarness();
    const guide = await rpc.guide({});
    expect(guide.text).toContain(JSON.stringify(EXIT_MANAGEMENT_EXAMPLE, null, 2));
    expect(guide.text).toContain("strategy.adjust_exits(");
    expect(guide.text).toContain("strategy.position_entry_id");
    const { parameters, observations, rules } = STRUCTURED_STRATEGY_EXAMPLE;
    const managed = await backtest(rpc, {
      name: "Guide example with stop and target rules",
      definition: {
        ...STRUCTURED_STRATEGY_EXAMPLE,
        parameters: [...parameters, ...EXIT_MANAGEMENT_EXAMPLE.parameters],
        observations: [...observations, ...EXIT_MANAGEMENT_EXAMPLE.observations],
        rules: { ...rules, exitManagement: EXIT_MANAGEMENT_EXAMPLE.exitManagement },
      },
    });
    const plain = await backtest(rpc, {
      name: "Guide example",
      definition: STRUCTURED_STRATEGY_EXAMPLE,
    });
    expect(managed.fills.length).toBeGreaterThan(0);
    expect(JSON.stringify(managed.fills)).not.toBe(JSON.stringify(plain.fills));
  });
});

describe("Gain since entry 空仓为未知", () => {
  it("取非仍是未知：空仓时「非（浮盈 ≥ x）」不成立，开仓规则从不执行", async () => {
    const rpc = rpcHarness();
    const result = await backtest(rpc, {
      name: "Unknown when flat",
      definition: {
        schemaVersion: 1,
        parameters: [{ id: "trigger", title: "Gain trigger", kind: "float", defval: 1 }],
        observations: [{ id: "gain", kind: "gainSinceEntry" }],
        rules: {
          entryExit: [
            {
              id: "never",
              condition: { kind: "not", condition: atLeast(gain, "trigger") },
              action: { kind: "open", direction: "long", entryId: "L" },
            },
          ],
        },
      },
    });
    expect(result.fills).toEqual([]);
  });
});

it("分批止盈以结构化开仓动作配档位，拒绝调整止盈价的管理规则", async () => {
  const rpc = rpcHarness(
    syntheticArchive([
      [100, 100, 100, 100],
      [100, 101, 99, 101],
      [101, 124, 100, 123],
    ]),
  );
  const condition = atLeast(close, "trigger");
  const definition = {
    schemaVersion: 1,
    parameters: [{ id: "trigger", title: "Trigger", kind: "float", defval: 95 }],
    observations: [{ id: "close", kind: "price", field: "close" }],
    rules: {
      entryExit: [
        {
          id: "buy",
          condition,
          action: {
            kind: "open",
            direction: "long",
            entryId: "L",
            size: { kind: "fixed", value: 1 },
            exit: {
              id: "X",
              stopLoss: percent(10),
              takeProfitTiers: [
                { level: percent(10), qtyPercent: 40 },
                { level: percent(20), qtyPercent: 60 },
              ],
            },
          },
        },
      ],
    },
  };
  const result = await backtest(rpc, { name: "Tiered", definition });
  expect(
    result.fills.filter((fill) => fill.trigger === "take_profit").map((fill) => fill.size),
  ).toEqual(["0.4", "0.6"]);
  expect(
    await rpc.saveStrategyVersion({
      ownerId: "owner",
      request: {
        name: "Invalid",
        definition: {
          ...definition,
          rules: {
            ...definition.rules,
            exitManagement: [
              { id: "move", condition, action: { kind: "moveTakeProfit", to: percent(5) } },
            ],
          },
        },
      },
    }),
  ).toMatchObject({
    ok: false,
    issues: [expect.objectContaining({ code: "tiered_take_profit_not_adjustable" })],
  });
});

it("无加仓规则时，分批止盈开仓与单档保留同一套规则优先级", async () => {
  const bars = [
    [100, 100, 100, 100],
    [100, 101, 99, 101],
    [101, 102, 100, 102],
    [102, 103, 100, 103],
  ] as const;
  const condition = atLeast(close, "trigger");
  const entry = {
    kind: "open",
    direction: "long",
    entryId: "L",
    size: { kind: "fixed", value: 1 },
  };
  const definition = (takeProfit: object) => ({
    schemaVersion: 1,
    parameters: [{ id: "trigger", title: "Trigger", kind: "float", defval: 95 }],
    observations: [{ id: "close", kind: "price", field: "close" }],
    rules: {
      entryExit: [
        { id: "long", condition, action: { ...entry, exit: { id: "X", ...takeProfit } } },
        { id: "short", condition, action: { ...entry, direction: "short", entryId: "S" } },
      ],
    },
  });
  const [single, tiered] = await Promise.all([
    backtest(rpcHarness(syntheticArchive(bars)), {
      name: "Single",
      definition: definition({ takeProfit: percent(20) }),
    }),
    backtest(rpcHarness(syntheticArchive(bars)), {
      name: "Tiered",
      definition: definition({ takeProfitTiers: [{ level: percent(20), qtyPercent: 100 }] }),
    }),
  ]);
  expect(tiered.fills).toEqual(single.fills);
  expect(tiered.fills.map(({ orderId }) => orderId)).toEqual(["L"]);
});

it("分批止盈沿用首次档位，signalClose 止损照常随重复信号更新", async () => {
  const rpc = rpcHarness(
    syntheticArchive([
      [100, 100, 100, 100],
      [100, 106, 99, 105],
      [105, 125.05, 100, 105],
      [105, 107, 92, 101],
    ]),
  );
  const result = await backtest(rpc, {
    name: "Signal close stop and tiers",
    definition: {
      schemaVersion: 1,
      parameters: [{ id: "trigger", title: "Trigger", kind: "float", defval: 95 }],
      observations: [{ id: "close", kind: "price", field: "close" }],
      rules: {
        entryExit: [
          {
            id: "buy",
            condition: atLeast(close, "trigger"),
            action: {
              kind: "open",
              direction: "long",
              entryId: "L",
              size: { kind: "fixed", value: 1 },
              exit: {
                id: "X",
                stopLoss: { ...percent(10), reference: "signalClose" },
                takeProfitTiers: [{ level: percent(25), qtyPercent: 50 }],
              },
            },
          },
        ],
      },
    },
  });
  expect(result.fills.filter(({ action }) => action === "close")).toMatchObject([
    { time: barTime(2), orderId: "X", size: "0.5", trigger: "take_profit" },
    { time: barTime(3), orderId: "X", size: "0.5", trigger: "stop" },
  ]);
});

it("同根反手与保本规则同时成立时，空仓只启用自己的分档", async () => {
  const rpc = rpcHarness(
    syntheticArchive([
      [100, 100, 100, 100],
      [100, 106, 99, 105],
      [101, 104, 99, 102],
      [102, 102, 94, 96],
    ]),
  );
  const result = await backtest(rpc, {
    name: "Reverse and move stop",
    definition: {
      schemaVersion: 1,
      parameters: [
        { id: "reverse", title: "Reverse above", kind: "float", defval: 104 },
        { id: "start", title: "Open long at", kind: "float", defval: 100 },
        { id: "profit", title: "Gain threshold", kind: "float", defval: 3 },
      ],
      observations: [
        { id: "close", kind: "price", field: "close" },
        { id: "gain", kind: "gainSinceEntry" },
      ],
      rules: {
        entryExit: [
          {
            id: "short",
            condition: atLeast(close, "reverse"),
            action: {
              kind: "open",
              direction: "short",
              entryId: "P",
              size: { kind: "fixed", value: 1 },
              exit: {
                id: "XS",
                takeProfitTiers: [{ level: { kind: "price", value: 95 }, qtyPercent: 100 }],
              },
            },
          },
          {
            id: "long",
            condition: { kind: "compare", op: "eq", left: close, right: parameter("start") },
            action: {
              kind: "open",
              direction: "long",
              entryId: "P",
              size: { kind: "fixed", value: 1 },
              exit: {
                id: "XL",
                stopLoss: percent(5),
                takeProfitTiers: [{ level: percent(20), qtyPercent: 50 }],
              },
            },
          },
        ],
        exitManagement: [
          {
            id: "breakeven",
            condition: atLeast(gain, "profit"),
            action: { kind: "moveStop", to: { kind: "breakeven" } },
          },
        ],
      },
    },
  });
  expect(result.fills.filter(({ action }) => action === "close")).toMatchObject([
    { time: barTime(2), orderId: "P", trigger: "market" },
    { time: barTime(3), orderId: "XS", trigger: "take_profit" },
  ]);
});
