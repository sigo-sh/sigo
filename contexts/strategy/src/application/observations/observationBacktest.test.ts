import { describe, expect, it } from "vitest";

import {
  CUSTOM_OBSERVATION_EXAMPLE,
  CUSTOM_OBSERVATION_REFERENCE_EXAMPLE,
} from "../../domain/guide/customObservationGuide";
import {
  ABOVE_SMA_20,
  backtestOf,
  createObservation,
  observation,
  OWNER,
  parameter,
  rpcHarness,
  save,
  trendDefinition,
  trendSource,
} from "./__fixtures__/libraryRpc";

// 自定义观察点的回测语义（SIG-202）：读输入 / 其他观察点 / memory、被引用两次、出错定位、独立的指标命名空间；关键用例与等价的
// 手写 DSL 回测逐字节比对。

describe("自定义观察点的回测语义", () => {
  it("指南里的示例原样出现、存进库、被结构化策略引用后能跑完回测", async () => {
    const rpc = rpcHarness();
    const guide = await rpc.guide({});
    expect(guide.text).toContain(JSON.stringify(CUSTOM_OBSERVATION_EXAMPLE, null, 2));
    expect(guide.text).toContain(JSON.stringify(CUSTOM_OBSERVATION_REFERENCE_EXAMPLE, null, 2));
    for (const tool of [
      "save_custom_observation",
      "list_custom_observations",
      "get_custom_observation",
    ]) {
      expect(guide.text).toContain(tool);
    }

    const saved = await createObservation(rpc, CUSTOM_OBSERVATION_EXAMPLE);
    const surge = observation(CUSTOM_OBSERVATION_REFERENCE_EXAMPLE.id);
    const result = await backtestOf(rpc, {
      name: "Guide example",
      definition: {
        schemaVersion: 1,
        parameters: [{ id: "volumeLength", title: "Volume average", kind: "int", defval: 20 }],
        observations: [{ ...CUSTOM_OBSERVATION_REFERENCE_EXAMPLE, libraryId: saved.id }],
        rules: {
          entryExit: [
            {
              id: "enter",
              condition: { kind: "true", observation: surge },
              action: {
                kind: "open",
                direction: "long",
                entryId: "long",
                exit: { id: "exit", stopLoss: { kind: "percent", value: 2 } },
              },
            },
          ],
        },
      },
    });
    expect((JSON.parse(result) as { fills: unknown[] }).fills.length).toBeGreaterThan(0);
  });

  it("读输入、读其他观察点、跨 K 线的 memory，与手写 DSL 的回测逐字节一致", async () => {
    const rpc = rpcHarness();
    const surge = await createObservation(rpc, {
      name: "Volume surge",
      description: "True when volume is above a multiple of its average.",
      output: "boolean",
      inputs: [
        { name: "length", label: "Average length", kind: "number" },
        { name: "multiple", label: "Multiple", kind: "number" },
      ],
      code: `const average = ta.sma(volume, inputs.length);
memory.bars = (typeof memory.bars === "number" ? memory.bars : 0) + 1;
if (!Number.isFinite(average) || memory.bars < 3) return null;
return volume.at(0) > average * inputs.multiple;`,
    });
    const momentum = await createObservation(rpc, {
      name: "RSI momentum",
      description: "How much the RSI changed since the previous candle.",
      output: "number",
      inputs: [{ name: "rsi", label: "RSI", kind: "number" }],
      code: `const previous = typeof memory.previous === "number" ? memory.previous : NaN;
memory.previous = inputs.rsi;
return inputs.rsi - previous;`,
    });
    expect(surge.reads).toEqual(["volume"]);
    expect(momentum.reads).toEqual([]);

    const definition = {
      schemaVersion: 1,
      parameters: [
        { id: "len", title: "Volume average", kind: "int", defval: 20 },
        { id: "buy", title: "Buy below", kind: "float", defval: 65 },
        { id: "drop", title: "Exit drop", kind: "float", defval: -6 },
      ],
      observations: [
        {
          id: "momentum",
          kind: "custom",
          libraryId: momentum.id,
          inputs: { rsi: observation("rsi") },
        },
        { id: "close", kind: "price", field: "close" },
        {
          id: "rsi",
          kind: "indicator",
          indicator: "rsi",
          source: observation("close"),
          length: 14,
        },
        {
          id: "surge",
          kind: "custom",
          libraryId: surge.id,
          inputs: { length: parameter("len"), multiple: 1.5 },
        },
      ],
      rules: {
        entryExit: [
          {
            id: "exit",
            condition: {
              kind: "compare",
              op: "lt",
              left: observation("momentum"),
              right: parameter("drop"),
            },
            action: { kind: "close", entryId: "long", reason: "Momentum dropped" },
          },
          {
            id: "enter",
            condition: {
              kind: "and",
              conditions: [
                { kind: "true", observation: observation("surge") },
                { kind: "not", condition: { kind: "true", observation: observation("surge", 1) } },
                { kind: "compare", op: "lt", left: observation("rsi"), right: parameter("buy") },
              ],
            },
            action: {
              kind: "open",
              direction: "long",
              entryId: "long",
              size: { kind: "percent_of_equity", value: 50 },
              exit: { id: "stop", stopLoss: { kind: "percent", value: 4 } },
            },
          },
        ],
      },
    };
    const source = `
const len = input.int("Volume average", 20);
const buy = input.float("Buy below", 65);
const drop = input.float("Exit drop", -6);

const rsi = ta.rsi(close, 14);
const previousRsi = typeof state.previousRsi === "number" ? state.previousRsi : NaN;
state.previousRsi = rsi;
const momentum = Number.isFinite(rsi - previousRsi) ? rsi - previousRsi : NaN;

const average = ta.sma(volume, len);
state.bars = (typeof state.bars === "number" ? state.bars : 0) + 1;
const surge = !Number.isFinite(average) || state.bars < 3 ? null : volume.at(0) > average * 1.5;
const previousSurge = typeof state.previousSurge === "boolean" ? state.previousSurge : null;
state.previousSurge = surge;

const exit = Number.isFinite(momentum) && Number.isFinite(drop) ? momentum < drop : null;
const notPrevious = previousSurge === null ? null : !previousSurge;
const cheap = Number.isFinite(rsi) ? rsi < buy : null;
const parts = [surge, notPrevious, cheap];
const enter = parts.includes(false) ? false : parts.includes(null) ? null : true;

if (exit === true) {
  strategy.close("long", { reason: "Momentum dropped" });
} else if (enter === true) {
  const reference = strategy.position_size > 0 ? strategy.position_avg_price : close.at(0);
  strategy.entry("long", "long", { qty: 50, qty_type: "percent_of_equity" });
  strategy.exit("stop", "long", { stop: reference * (1 - 4 / 100) });
}
`;
    const params = { "Volume average": 12, "Exit drop": -4 };
    const actual = await backtestOf(rpc, { name: "Rules", definition }, params);
    const expected = await backtestOf(rpc, { name: "Code", source }, params);
    expect(actual).toBe(expected);
    const fills = (JSON.parse(actual) as { fills: { action: string; reason: string | null }[] })
      .fills;
    expect(fills).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ action: "open" }),
        expect.objectContaining({ action: "close", reason: "Momentum dropped" }),
      ]),
    );
  });

  it("同一条被引用两次：各自的 memory 与 ta 实例，与手写 DSL 的回测逐字节一致", async () => {
    const rpc = rpcHarness();
    const warmed = await createObservation(rpc, {
      name: "Warmed average",
      description: "The close average, given only after the warm-up counter is full.",
      output: "number",
      inputs: [
        { name: "length", label: "Average length", kind: "number" },
        { name: "step", label: "Warm-up step", kind: "number" },
      ],
      code: `const average = ta.sma(close, inputs.length);
memory.bars = (typeof memory.bars === "number" ? memory.bars : 0) + inputs.step;
return memory.bars >= 30 ? average : NaN;`,
    });
    const fast = observation("fast");
    const slow = observation("slow");
    const definition = {
      schemaVersion: 1,
      parameters: [],
      observations: [
        { id: "fast", kind: "custom", libraryId: warmed.id, inputs: { length: 5, step: 1 } },
        { id: "slow", kind: "custom", libraryId: warmed.id, inputs: { length: 20, step: 3 } },
      ],
      rules: {
        entryExit: [
          {
            id: "exit",
            condition: { kind: "cross", direction: "below", left: fast, right: slow },
            action: { kind: "close", entryId: "long" },
          },
          {
            id: "enter",
            condition: { kind: "cross", direction: "above", left: fast, right: slow },
            action: { kind: "open", direction: "long", entryId: "long" },
          },
        ],
      },
    };
    const source = `
const fastAverage = ta.sma(close, 5);
state.fastBars = (typeof state.fastBars === "number" ? state.fastBars : 0) + 1;
const fast = state.fastBars >= 30 && Number.isFinite(fastAverage) ? fastAverage : NaN;
const slowAverage = ta.sma(close, 20);
state.slowBars = (typeof state.slowBars === "number" ? state.slowBars : 0) + 3;
const slow = state.slowBars >= 30 && Number.isFinite(slowAverage) ? slowAverage : NaN;
const ready = Number.isFinite(fast) && Number.isFinite(slow);
const below = ta.crossunder(fast, slow);
const above = ta.crossover(fast, slow);
const wasReady = state.ready === true;
state.ready = ready;
if (ready && wasReady && below) {
  strategy.close("long");
} else if (ready && wasReady && above) {
  strategy.entry("long", "long");
}
`;
    const actual = await backtestOf(rpc, { name: "Rules", definition });
    const expected = await backtestOf(rpc, { name: "Code", source });
    expect(actual).toBe(expected);
    expect((JSON.parse(actual) as { fills: unknown[] }).fills.length).toBeGreaterThan(0);
  });

  it("代码里引用 observe（函数自身）在策略里同样可用", async () => {
    const rpc = rpcHarness();
    const selfAware = await createObservation(rpc, {
      ...ABOVE_SMA_20,
      code: `const average = ta.sma(close, 20);
if (typeof observe !== "function") return null;
return close.at(0) > average;`,
    });
    const rules = await backtestOf(rpc, {
      name: "Rules",
      definition: trendDefinition(selfAware.id),
    });
    expect(rules).toBe(await backtestOf(rpc, { name: "Code", source: trendSource(20) }));
  });

  it("观察点代码出错：回测失败，行列换回观察点自己的代码，并标明是哪个观察点", async () => {
    const rpc = rpcHarness();
    const broken = await createObservation(rpc, {
      ...ABOVE_SMA_20,
      code: 'const average = ta.sma(close, 20);\nif (close.at(0) > 0) throw new Error("boom");\nreturn true;',
    });
    const saved = await save(rpc, { name: "Broken", definition: trendDefinition(broken.id) });
    const result = await rpc.runStrategyBacktest({
      ownerId: OWNER,
      request: {
        versionId: saved.version.id,
        config: { coin: "BTC", interval: "4h", leverage: 2 },
        lookback: { amount: 1, unit: "years" },
      },
    });
    expect(result).toMatchObject({
      ok: true,
      backtest: {
        outcome: {
          status: "failed",
          error: {
            code: "runtime_error",
            observation: {
              observationId: "trend",
              libraryId: broken.id,
              revision: 1,
              name: "Above average",
              line: 2,
              column: 28,
            },
          },
        },
      },
    });
  });

  it("观察点里有条件地调 ta.*：内置同款指标的回测不受影响（各自独立的指标命名空间）", async () => {
    const rpc = rpcHarness();
    const sometimes = await createObservation(rpc, {
      name: "Sometimes average",
      description: "The 20-candle average, computed only on up candles.",
      output: "number",
      code: "if (close.at(0) > close.at(1)) return ta.sma(close, 20);\nreturn 0;",
    });
    const average = {
      id: "average",
      kind: "indicator",
      indicator: "sma",
      source: observation("close"),
      length: 20,
    };
    const rules = {
      entryExit: [
        {
          id: "exit",
          condition: {
            kind: "compare",
            op: "lt",
            left: observation("close"),
            right: observation("average"),
          },
          action: { kind: "close", entryId: "long" },
        },
        {
          id: "enter",
          condition: {
            kind: "compare",
            op: "gt",
            left: observation("close"),
            right: observation("average"),
          },
          action: { kind: "open", direction: "long", entryId: "long" },
        },
      ],
    };
    const builtIn = {
      schemaVersion: 1,
      parameters: [],
      observations: [{ id: "close", kind: "price", field: "close" }, average],
      rules,
    };
    const alone = await backtestOf(rpc, { name: "Built-in only", definition: builtIn });
    const withCustom = await backtestOf(rpc, {
      name: "Custom first",
      definition: {
        ...builtIn,
        observations: [
          { id: "sometimes", kind: "custom", libraryId: sometimes.id },
          ...builtIn.observations,
        ],
      },
    });
    expect(withCustom).toBe(alone);

    // 对照：同样的条件调用放在脚本自身的调用顺序里（没有命名空间），内置那条均线就被它抢走实例、结果变了
    const shared = await backtestOf(rpc, {
      name: "Shared order",
      source: `
if (close.at(0) > close.at(1)) ta.sma(close, 20);
const average = ta.sma(close, 20);
const ready = Number.isFinite(average);
if (ready && close.at(0) < average) {
  strategy.close("long");
} else if (ready && close.at(0) > average) {
  strategy.entry("long", "long");
}
`,
    });
    expect(shared).not.toBe(alone);
  });
});
