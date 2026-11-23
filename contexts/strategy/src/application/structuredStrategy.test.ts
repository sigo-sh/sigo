import { DatabaseSync } from "node:sqlite";
import { runInThisContext } from "node:vm";

import { describe, expect, it } from "vitest";

import { STRUCTURED_STRATEGY_EXAMPLE } from "../domain/guide/structuredStrategyGuide";
import { TIMEFRAME_MS } from "../domain/value-objects/timeframe";
import { archiveKeys } from "../infrastructure/archive/chunkFormat";
import { SAMPLE_ARCHIVE_RANGE, SAMPLE_CHUNKS } from "../infrastructure/archive/sampleArchive";
import { createInProcessStrategyRpc } from "../testing/inProcessStrategyRpc";

function rpcHarness(chunks?: ReadonlyMap<string, unknown>) {
  return createInProcessStrategyRpc(
    {
      openDatabase: () => new DatabaseSync(":memory:"),
      evaluate: (source, filename) => runInThisContext(source, { filename }),
    },
    chunks,
  );
}

describe("结构化策略版本", () => {
  it("按稳定 ID 存回定义，同一脚本还能追加纯代码版本", async () => {
    const rpc = rpcHarness();
    const owner = "owner";
    const definition = {
      schemaVersion: 1,
      parameters: [{ id: "ceiling", title: "Ceiling", kind: "float", defval: 100_000 }],
      observations: [{ id: "price", kind: "price", label: "Close", field: "close" }],
      rules: {
        entryExit: [
          {
            id: "open",
            name: "Open below ceiling",
            condition: {
              kind: "compare",
              op: "lt",
              left: { kind: "observation", id: "price" },
              right: { kind: "parameter", id: "ceiling" },
            },
            action: { kind: "open", direction: "long", entryId: "long" },
          },
        ],
      },
    };
    const saved = await rpc.saveStrategyVersion({
      ownerId: owner,
      request: { name: "Rules", definition },
    });
    if (!saved.ok) throw new Error(JSON.stringify(saved));
    expect(saved.version.definition).toEqual(definition);
    expect(saved.version.params).toEqual([{ title: "Ceiling", kind: "float", defval: 100_000 }]);

    const legacy = await rpc.saveStrategyVersion({
      ownerId: owner,
      request: {
        scriptId: saved.script.id,
        source: 'strategy.entry("long", "long");',
      },
    });
    if (!legacy.ok) throw new Error(JSON.stringify(legacy));
    expect(legacy.version.number).toBe(2);
    expect(legacy.version).not.toHaveProperty("definition");

    const detail = await rpc.getStrategy({
      ownerId: owner,
      request: {
        scriptId: saved.script.id,
        versionId: saved.version.id,
      },
    });
    if (!detail.ok) throw new Error(detail.error);
    expect(detail.overview.version?.definition).toEqual(definition);
    expect(detail.overview.versions[0]).not.toHaveProperty("definition");
  });
});

const close = { kind: "observation", id: "close" } as const;
const rsi = { kind: "observation", id: "rsi" } as const;
const parameter = (id: string) => ({ kind: "parameter", id }) as const;
const percent = (value: number | ReturnType<typeof parameter>) =>
  ({ kind: "percent", value }) as const;

async function backtest(
  rpc: ReturnType<typeof rpcHarness>,
  content: Parameters<ReturnType<typeof rpcHarness>["saveStrategyVersion"]>[0]["request"],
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

describe("结构化规则回测", () => {
  it("保存风险定仓时要求明确的止损，并定位到规则", async () => {
    const rpc = rpcHarness();
    const result = await rpc.saveStrategyVersion({
      ownerId: "owner",
      request: {
        name: "Risk without stop",
        definition: {
          schemaVersion: 1,
          parameters: [],
          observations: [{ id: "close", kind: "price", field: "close" }],
          rules: {
            entryExit: [
              {
                id: "risk-entry",
                condition: { kind: "compare", op: "eq", left: close, right: close },
                action: {
                  kind: "open",
                  direction: "long",
                  entryId: "long",
                  size: { kind: "risk", value: 1 },
                  exit: { id: "exit", takeProfit: percent(5) },
                },
              },
            ],
          },
        },
      },
    });
    expect(result).toMatchObject({
      ok: false,
      error: "invalid_definition",
      issues: [
        {
          code: "risk_requires_stop_loss",
          ruleId: "risk-entry",
          path: ["rules", "entryExit", 0, "action", "exit", "stopLoss"],
        },
      ],
    });
    expect(await rpc.listStrategies({ ownerId: "owner" })).toEqual([]);
  });

  it("指南里的结构化示例可直接保存并完成回测", async () => {
    const rpc = rpcHarness();
    const guide = await rpc.guide({});
    expect(guide.text).toContain(JSON.stringify(STRUCTURED_STRATEGY_EXAMPLE, null, 2));
    const result = await backtest(rpc, {
      name: "Guide example",
      definition: STRUCTURED_STRATEGY_EXAMPLE,
    });
    expect(result.fills.length).toBeGreaterThan(0);
  });

  it("保存拒绝关闭通知的只通知动作及越界风险百分比", async () => {
    const rpc = rpcHarness();
    const condition = { kind: "compare", op: "eq", left: close, right: close };
    const result = await rpc.saveStrategyVersion({
      ownerId: "owner",
      request: {
        name: "Invalid risk and notify",
        definition: {
          schemaVersion: 1,
          parameters: [],
          observations: [{ id: "close", kind: "price", field: "close" }],
          rules: {
            entryExit: [
              { id: "alert", condition, action: { kind: "notify", notify: false } },
              ...[0, 101].map((value) => ({
                id: `risk-${value}`,
                condition,
                action: {
                  kind: "open",
                  direction: "long",
                  entryId: "long",
                  size: { kind: "risk", value },
                  exit: { id: "stop", stopLoss: percent(1) },
                },
              })),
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
          ruleId: "alert",
          path: ["rules", "entryExit", 0, "action", "notify"],
        }),
        ...[0, 101].map((value, index) =>
          expect.objectContaining({
            code: "invalid_value",
            ruleId: `risk-${value}`,
            path: ["rules", "entryExit", index + 1, "action", "size", "value"],
          }),
        ),
      ]),
    });
  });

  it("风险定仓按十进制止损距离截 lot、按购买力截上限，与手写 DSL 逐字节一致", async () => {
    const { coin, interval, from } = SAMPLE_ARCHIVE_RANGE;
    const marketKey = archiveKeys.market(coin);
    const month = "2025-01";
    const candles = [0, 1, 2].map((index) => [
      from + index * TIMEFRAME_MS[interval],
      "100.3",
      "100.4",
      "100.1",
      "100.3",
      "1",
    ]);
    const rpc = rpcHarness(
      new Map([
        [marketKey, SAMPLE_CHUNKS.get(marketKey)],
        [
          archiveKeys.candles(coin, interval, month),
          { v: 1, coin, interval, month, revision: 1, candles },
        ],
      ]),
    );
    const definition = {
      schemaVersion: 1,
      parameters: [{ id: "risk", title: "Risk", kind: "float", defval: 0.001 }],
      observations: [{ id: "close", kind: "price", field: "close" }],
      rules: {
        entryExit: [
          {
            id: "risk-entry",
            condition: { kind: "compare", op: "eq", left: close, right: close },
            action: {
              kind: "open",
              direction: "long",
              entryId: "long",
              size: { kind: "risk", value: parameter("risk") },
              limitPrice: percent(0.1),
              exit: { id: "stop", stopLoss: { kind: "price", value: 100.1 } },
            },
          },
        ],
      },
    };
    const source = `
const risk = input.float("Risk", 0.001, { minval: 5e-324, maxval: 100 });
strategy.exit("stop", "long", { stop: 100.1 });
strategy.entry("long", "long", { qty: risk, qty_type: "risk", limit: close.at(0) * (1 - 0.1 / 100) });
`;
    const actual = await backtest(rpc, { name: "Risk rules", definition });
    const expected = await backtest(rpc, { name: "Risk code", source });
    expect(JSON.stringify(actual)).toBe(JSON.stringify(expected));
    expect(actual.fills[0]).toMatchObject({ action: "open", price: "100.2", size: "1" });
    const capped = await backtest(rpc, { name: "Capped risk", definition }, { Risk: 100 });
    expect(capped.fills[0]).toMatchObject({ action: "open", price: "100.2", size: "199.60079" });
    await expect(
      backtest(rpc, { name: "Invalid risk override", definition }, { Risk: 101 }),
    ).rejects.toThrow();
    await expect(
      backtest(rpc, {
        name: "Invalid code risk",
        source: 'strategy.entry("long", "long", { qty: 101, qty_type: "risk" });',
      }),
    ).rejects.toThrow("risk qty must be at most 100");
  });

  it("与手写 DSL 的报告、权益曲线和成交明细逐字节一致", async () => {
    const rpc = rpcHarness();
    const definition = {
      schemaVersion: 1,
      parameters: [
        { id: "period", title: "RSI period", kind: "int", defval: 12 },
        { id: "size", title: "Size", kind: "float", defval: 45 },
        { id: "stop", title: "Stop", kind: "float", defval: 2 },
        { id: "buy", title: "Buy below", kind: "float", defval: 40 },
        { id: "sell", title: "Sell above", kind: "float", defval: 60 },
        { id: "close", title: "Recover above", kind: "float", defval: 51 },
      ],
      observations: [
        {
          id: "rsi",
          kind: "indicator",
          indicator: "rsi",
          source: close,
          length: parameter("period"),
        },
        { id: "close", kind: "price", field: "close" },
      ],
      rules: {
        entryExit: [
          {
            id: "close-long",
            condition: { kind: "cross", direction: "above", left: rsi, right: parameter("close") },
            action: { kind: "close", entryId: "long", reason: "RSI recovered" },
          },
          {
            id: "open-long",
            condition: { kind: "compare", op: "lt", left: rsi, right: parameter("buy") },
            action: {
              kind: "open",
              direction: "long",
              entryId: "long",
              size: { kind: "percent_of_equity", value: parameter("size") },
              exit: {
                id: "long-stop",
                stopLoss: percent(parameter("stop")),
                takeProfit: percent(4),
              },
            },
          },
          {
            id: "open-short",
            condition: {
              kind: "and",
              conditions: [
                { kind: "compare", op: "gt", left: rsi, right: parameter("sell") },
                { kind: "compare", op: "lt", left: rsi, right: { ...rsi, barsAgo: 1 } },
              ],
            },
            action: {
              kind: "open",
              direction: "short",
              entryId: "short",
              size: { kind: "percent_of_equity", value: parameter("size") },
              limitPrice: percent(0.2),
              exit: {
                id: "short-trail",
                trailingStop: { distance: percent(0.8), activationPrice: percent(0.5) },
              },
            },
          },
        ],
      },
    };

    const source = `
const period = input.int("RSI period", 12, { minval: 1, maxval: 5000 });
const size = input.float("Size", 45, { minval: 5e-324 });
const stop = input.float("Stop", 2, { minval: 0.01, maxval: 99.99 });
const buyBelow = input.float("Buy below", 40);
const sellAbove = input.float("Sell above", 60);
const recoverAbove = input.float("Recover above", 51);

const currentRsi = ta.rsi(close, period);
const previousRsi = state.lastRsi ?? NaN;
state.lastRsi = currentRsi;
const recovered = ta.crossover(currentRsi, recoverAbove);
const mark = close.at(0);

if (recovered) {
  strategy.close("long", { reason: "RSI recovered" });
} else if (currentRsi < buyBelow) {
  const entryReference = strategy.position_size > 0 ? strategy.position_avg_price : mark;
  strategy.entry("long", "long", { qty: size, qty_type: "percent_of_equity" });
  strategy.exit("long-stop", "long", {
    stop: entryReference * (1 - stop / 100),
    limit: entryReference * (1 + 4 / 100),
  });
} else if (currentRsi > sellAbove && currentRsi < previousRsi) {
  const limit = mark * (1 + 0.2 / 100);
  const entryReference = strategy.position_size < 0 ? strategy.position_avg_price : limit;
  strategy.entry("short", "short", { qty: size, qty_type: "percent_of_equity", limit });
  strategy.exit("short-trail", "short", {
    trail_offset: entryReference * (0.8 / 100),
    trail_price: entryReference * (1 - 0.5 / 100),
  });
}
`;

    const params = { "RSI period": 14, Size: 32, Stop: 1.7 };
    const actual = await backtest(rpc, { name: "Rules", definition }, params);
    const expected = await backtest(rpc, { name: "Code", source }, params);
    expect(JSON.stringify(actual)).toBe(JSON.stringify(expected));
    expect(actual.fills).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ action: "open", side: "buy", orderId: "long" }),
        expect.objectContaining({
          action: "open",
          side: "sell",
          orderId: "short",
          trigger: "limit",
        }),
        expect.objectContaining({ action: "close", reason: "RSI recovered", trigger: "market" }),
        expect.objectContaining({ action: "close", trigger: "stop" }),
        expect.objectContaining({ action: "close", trigger: "take_profit" }),
        expect.objectContaining({ action: "close", trigger: "trailing_stop" }),
      ]),
    );
  });

  it("开仓条件连续成立时按持仓均价设置百分比止损", async () => {
    const rpc = rpcHarness();
    const definition = {
      schemaVersion: 1,
      parameters: [{ id: "floor", title: "Floor", kind: "float", defval: 1 }],
      observations: [{ id: "close", kind: "price", field: "close" }],
      rules: {
        entryExit: [
          {
            id: "continuously-long",
            condition: { kind: "compare", op: "gt", left: close, right: parameter("floor") },
            action: {
              kind: "open",
              direction: "long",
              entryId: "held-long",
              exit: { id: "held-stop", stopLoss: percent(1.4) },
            },
          },
        ],
      },
    };
    const actual = await backtest(rpc, { name: "Rules", definition });
    const reference = await backtest(rpc, {
      name: "Code",
      source: `
const floor = input.float("Floor", 1);
if (close.at(0) > floor) {
  const entryPrice = strategy.position_size > 0 ? strategy.position_avg_price : close.at(0);
  strategy.entry("held-long", "long");
  strategy.exit("held-stop", "held-long", { stop: entryPrice * (1 - 1.4 / 100) });
}
`,
    });
    expect(JSON.stringify(actual)).toBe(JSON.stringify(reference));
    expect(actual.fills).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ action: "close", orderId: "held-stop", trigger: "stop" }),
      ]),
    );
  });

  it("连续重挂时仍在上涨 3% 后启动追踪，回落时与手写 DSL 一样离场", async () => {
    const { coin, interval, from } = SAMPLE_ARCHIVE_RANGE;
    const barMs = TIMEFRAME_MS[interval];
    const closes = Array.from(
      { length: 80 },
      (_, index) => 10_000 + (index < 40 ? index : 78 - index) * 10,
    );
    const candles = closes.map((price, index) => {
      const open = closes[index - 1] ?? price - 10;
      return [
        from + index * barMs,
        String(open),
        String(Math.max(open, price)),
        String(Math.min(open, price)),
        String(price),
        "1",
      ];
    });
    const marketKey = archiveKeys.market(coin);
    const month = "2025-01";
    const rpc = rpcHarness(
      new Map([
        [marketKey, SAMPLE_CHUNKS.get(marketKey)],
        [
          archiveKeys.candles(coin, interval, month),
          { v: 1, coin, interval, month, revision: 1, candles },
        ],
      ]),
    );
    const definition = {
      schemaVersion: 1,
      parameters: [],
      observations: [{ id: "close", kind: "price", field: "close" }],
      rules: {
        entryExit: [
          {
            id: "long",
            condition: { kind: "compare", op: "eq", left: close, right: close },
            action: {
              kind: "open",
              direction: "long",
              entryId: "long",
              exit: {
                id: "trail",
                trailingStop: { distance: percent(0.5), activationPrice: percent(3) },
              },
            },
          },
        ],
      },
    };
    const actual = await backtest(rpc, { name: "Rules", definition });
    const reference = await backtest(rpc, {
      name: "Code",
      source: `
const entryReference = strategy.position_size > 0 ? strategy.position_avg_price : close.at(0);
strategy.entry("long", "long");
strategy.exit("trail", "long", {
  trail_offset: entryReference * (0.5 / 100),
  trail_price: entryReference * (1 + 3 / 100),
});
`,
    });
    expect(actual.report.period.bars).toBe(80);
    const closed = actual.fills.find(({ action }) => action === "close");
    expect(closed).toMatchObject({ orderId: "trail", trigger: "trailing_stop" });
    expect(closed?.time).toBeGreaterThanOrEqual(from + 40 * barMs);
    expect(JSON.stringify(actual)).toBe(JSON.stringify(reference));
  });

  it("A、B、C 同时成立时只执行优先级最高的一条，跳过可压住后面的开多和开空", async () => {
    const rpc = rpcHarness();
    const A = { kind: "compare", op: "gt", left: close, right: parameter("a") };
    const B = { kind: "compare", op: "lt", left: close, right: parameter("b") };
    const C = { kind: "compare", op: "gt", left: close, right: parameter("c") };
    const skip = {
      id: "skip-AC",
      condition: { kind: "and", conditions: [A, C] },
      action: { kind: "skip" },
    };
    const short = {
      id: "open-C",
      condition: C,
      action: { kind: "open", direction: "short", entryId: "short" },
    };
    const missing = {
      id: "missing-data",
      condition: {
        kind: "not",
        condition: {
          kind: "cross",
          direction: "above",
          left: { ...close, barsAgo: 5000 },
          right: parameter("a"),
        },
      },
      action: { kind: "open", direction: "short", entryId: "missing" },
    };
    const long = {
      id: "open-AB",
      condition: {
        kind: "and",
        conditions: [A, { kind: "or", conditions: [missing.condition, B] }],
      },
      action: { kind: "open", direction: "long", entryId: "long" },
    };
    const definition = {
      schemaVersion: 1,
      parameters: [
        { id: "a", title: "A", kind: "float", defval: 50_000 },
        { id: "b", title: "B", kind: "float", defval: 150_000 },
        { id: "c", title: "C", kind: "float", defval: 60_000 },
      ],
      observations: [{ id: "close", kind: "price", field: "close" }],
    };
    const skipped = await backtest(rpc, {
      name: "Skip first",
      definition: { ...definition, rules: { entryExit: [missing, skip, long, short] } },
    });
    expect(skipped.fills).toEqual([]);

    const entered = await backtest(rpc, {
      name: "First enabled rule",
      definition: {
        ...definition,
        rules: { entryExit: [missing, { ...skip, enabled: false }, long, short] },
      },
    });
    expect(entered.fills.length).toBeGreaterThan(0);
    expect(entered.fills.every((fill) => fill.orderId === "long")).toBe(true);
  });

  it("只通知压住后面的交易规则，通知和等价 DSL 的回测事件一致", async () => {
    const rpc = rpcHarness();
    const condition = { kind: "compare", op: "eq", left: close, right: close };
    const alert = {
      id: "private-rule-id",
      name: "Private rule name",
      condition,
      action: { kind: "notify" },
    };
    const open = {
      id: "open-after-alert",
      condition,
      action: { kind: "open", direction: "long", entryId: "long", notify: true },
    };
    const definition = {
      schemaVersion: 1,
      parameters: [],
      observations: [{ id: "close", kind: "price", field: "close" }],
      rules: { entryExit: [alert, open] },
    };
    const actual = await backtest(rpc, { name: "Notify only first", definition });
    const reference = await backtest(rpc, {
      name: "Notify only code",
      source: 'strategy.notify("private-rule-id");',
    });
    expect(JSON.stringify(actual)).toBe(JSON.stringify(reference));
    expect(actual.fills).toEqual([]);
    expect(actual.notifications).toHaveLength(actual.report.period.bars);
    expect(actual.notifications?.[0]).toEqual({
      kind: "rule_notification",
      time: actual.report.period.from + TIMEFRAME_MS["4h"],
      ruleId: "private-rule-id",
    });

    const withTrade = await backtest(rpc, {
      name: "Notify along with entry",
      definition: { ...definition, rules: { entryExit: [open] } },
    });
    expect(withTrade.fills[0]).toMatchObject({ action: "open", orderId: "long" });
    expect(withTrade.notifications?.[0]).toMatchObject({ ruleId: "open-after-alert" });
  });

  it("一次返回嵌套条件、动作及观察点的多处错误，且不创建策略", async () => {
    const rpc = rpcHarness();
    const result = await rpc.saveStrategyVersion({
      ownerId: "owner",
      request: {
        name: "Broken rules",
        definition: {
          schemaVersion: 1,
          parameters: [],
          observations: [
            {
              id: "self",
              kind: "indicator",
              indicator: "ema",
              source: { kind: "observation", id: "self" },
              length: 0,
            },
          ],
          rules: {
            entryExit: [
              {
                id: "bad",
                enabled: false,
                condition: {
                  kind: "and",
                  conditions: [
                    { kind: "compare", op: "gt", left: close, right: parameter("missing") },
                    { kind: "compare", op: "above", left: rsi, right: parameter("missing") },
                  ],
                },
                action: {
                  kind: "open",
                  direction: "long",
                  entryId: "long",
                  reason: 42,
                  exit: { id: "empty" },
                },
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
        {
          code: "unknown_observation",
          ruleId: "bad",
          path: ["rules", "entryExit", 0, "condition", "conditions", 0, "left", "id"],
          message: expect.stringContaining("close"),
        },
        {
          code: "unknown_parameter",
          ruleId: "bad",
          path: ["rules", "entryExit", 0, "condition", "conditions", 0, "right", "id"],
          message: expect.stringContaining("missing"),
        },
        expect.objectContaining({
          ruleId: "bad",
          path: ["rules", "entryExit", 0, "condition", "conditions", 1, "op"],
        }),
        expect.objectContaining({
          code: "empty_exit",
          ruleId: "bad",
          path: ["rules", "entryExit", 0, "action", "exit"],
        }),
        expect.objectContaining({
          ruleId: "bad",
          path: ["rules", "entryExit", 0, "action", "reason"],
        }),
        expect.objectContaining({
          code: "observation_cycle",
          path: ["observations", 0, "source", "id"],
        }),
        expect.objectContaining({ code: "invalid_value", path: ["observations", 0, "length"] }),
      ]),
    });
    expect(await rpc.listStrategies({ ownerId: "owner" })).toEqual([]);
  });
});
