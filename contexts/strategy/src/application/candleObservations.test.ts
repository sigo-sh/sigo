import { DatabaseSync } from "node:sqlite";
import { runInThisContext } from "node:vm";

import { describe, expect, it } from "vitest";

import type { StructuredStrategyDefinition } from "../domain/structured/definition";
import { TIMEFRAME_MS } from "../domain/value-objects/timeframe";
import { archiveKeys, MarketChunkSchema } from "../infrastructure/archive/chunkFormat";
import { SAMPLE_ARCHIVE_RANGE, SAMPLE_CHUNKS } from "../infrastructure/archive/sampleArchive";
import { createInProcessStrategyRpc } from "../testing/inProcessStrategyRpc";

const { from } = SAMPLE_ARCHIVE_RANGE;
const hour = TIMEFRAME_MS["1h"];
const market = { coin: "BTC", interval: "1h" } as const;

function fixture(ethCloses: readonly (readonly [number, string])[]) {
  const month = "2025-01";
  const bars = (closes: readonly (readonly [number, string])[]) =>
    closes.map(([offset, close]) => [from + offset * hour, close, close, close, close, "1"]);
  const chunks = new Map(SAMPLE_CHUNKS);
  const btc = MarketChunkSchema.parse(SAMPLE_CHUNKS.get(archiveKeys.market("BTC")));
  chunks.set(archiveKeys.market("ETH"), { ...btc, coin: "ETH" });
  chunks.set(archiveKeys.candles("BTC", "1h", month), {
    v: 1,
    ...market,
    month,
    revision: 1,
    candles: bars(Array.from({ length: 12 }, (_, index) => [index, index < 8 ? "100" : "101"])),
  });
  chunks.set(archiveKeys.candles("ETH", "4h", month), {
    v: 1,
    coin: "ETH",
    interval: "4h",
    month,
    revision: 1,
    candles: bars(ethCloses),
  });
  return createInProcessStrategyRpc(
    {
      openDatabase: () => new DatabaseSync(":memory:"),
      evaluate: (source, filename) => runInThisContext(source, { filename }),
    },
    chunks,
    market,
  );
}

const price = { kind: "observation", id: "eth" } as const;
const ceiling = { kind: "parameter", id: "ceiling" } as const;
const definition: StructuredStrategyDefinition = {
  schemaVersion: 1,
  parameters: [{ id: "ceiling", title: "Ceiling", kind: "float", defval: 50 }],
  observations: [{ id: "eth", kind: "price", field: "close", coin: "ETH", interval: "4h" }],
  rules: {
    entryExit: [
      {
        id: "enter",
        condition: {
          kind: "and",
          conditions: [
            { kind: "compare", op: "lt", left: price, right: ceiling },
            { kind: "compare", op: "gt", left: { ...price, barsAgo: 1 }, right: ceiling },
          ],
        },
        action: { kind: "open", entryId: "short", direction: "short" },
      },
      {
        id: "exit",
        condition: {
          kind: "not",
          condition: { kind: "compare", op: "lt", left: price, right: ceiling },
        },
        action: { kind: "close", entryId: "short" },
      },
    ],
  },
};

async function backtest(
  rpc: ReturnType<typeof fixture>,
  script: Parameters<typeof rpc.saveStrategyVersion>[0]["request"],
) {
  const save = await rpc.saveStrategyVersion({ ownerId: "owner", request: script });
  if (!save.ok) throw new Error(JSON.stringify(save));
  const run = await rpc.runStrategyBacktest({
    ownerId: "owner",
    request: {
      versionId: save.version.id,
      config: { ...market, leverage: 1 },
      lookback: { amount: 1, unit: "years" },
    },
  });
  if (!run.ok || run.backtest.outcome.status !== "completed") throw new Error(JSON.stringify(run));
  const details = await rpc.getBacktestDetails("owner", run.backtest.id);
  if (!details.ok) throw new Error(JSON.stringify(details));
  return { report: run.backtest.outcome.result, ...details.details };
}

describe("跨币与多周期 K 线观察点", () => {
  it("保存时返回归档不认识的引用币，且不创建策略", async () => {
    const rpc = fixture([]);
    const result = await rpc.saveStrategyVersion({
      ownerId: "owner",
      request: {
        name: "Unknown",
        source: 'candle("close", "BOGUS", "4h", 0);',
      },
    });
    expect(result).toEqual({ ok: false, error: "unknown_market", coin: "BOGUS" });
    expect(await rpc.listStrategies({ ownerId: "owner" })).toEqual([]);
  });

  it("1h 判断只读取已收盘的 ETH 4h，回看也是 4h，与手写 DSL 逐字节一致", async () => {
    const rpc = fixture([
      [0, "100"],
      [4, "10"],
    ]);
    const actual = await backtest(rpc, { name: "Rules", definition });
    const expected = await backtest(rpc, {
      name: "Code",
      source: `
const ceiling = input.float("Ceiling", 50);
const price = candle("close", "ETH", "4h", 0);
const previous = candle("close", "ETH", "4h", 1);
if (price < ceiling && previous > ceiling) strategy.entry("short", "short");
else if (Number.isFinite(price) && !(price < ceiling)) strategy.close("short");
`,
    });
    expect(JSON.stringify(actual)).toBe(JSON.stringify(expected));
    expect(actual.fills).toEqual([
      expect.objectContaining({ action: "open", side: "sell", time: from + 8 * hour }),
    ]);
  });

  it.each([
    ["没有历史", []],
    ["只能读到更旧的根", [[0, "100"]]],
  ] as const)("缺掉应收盘的根（%s）时，即使取非条件也不成立", async (_, ethCloses) => {
    const rpc = fixture(ethCloses);
    const result = await backtest(rpc, {
      name: "Unknown",
      definition: {
        ...definition,
        parameters: [
          ...definition.parameters,
          { id: "after-gap", title: "After gap", kind: "float", defval: 100 },
        ],
        observations: [
          ...definition.observations,
          { id: "primary", kind: "price", field: "close" },
        ],
        rules: {
          entryExit: [
            {
              id: "missing",
              condition: {
                kind: "and",
                conditions: [
                  definition.rules.entryExit[1]!.condition,
                  {
                    kind: "compare",
                    op: "gt",
                    left: { kind: "observation", id: "primary" },
                    right: { kind: "parameter", id: "after-gap" },
                  },
                ],
              },
              action: { kind: "open", entryId: "unexpected", direction: "long" },
            },
          ],
        },
      },
    });
    expect(result.fills).toEqual([]);
  });

  it("结构化校验定位到 HIP-3 币名和 5m 引用字段", async () => {
    const result = await fixture([]).saveStrategyVersion({
      ownerId: "owner",
      request: {
        name: "Invalid",
        definition: {
          ...definition,
          observations: [
            { id: "eth", kind: "price", field: "close", coin: "xyz:ETH", interval: "5m" },
          ],
        },
      },
    });
    expect(result).toMatchObject({
      ok: false,
      error: "invalid_definition",
      issues: expect.arrayContaining([
        expect.objectContaining({ path: ["observations", 0, "coin"] }),
        expect.objectContaining({ path: ["observations", 0, "interval"] }),
      ]),
    });
  });

  it("结构化校验把第五组选择器关联到引用它的规则", async () => {
    const coins = ["ETH", "SOL", "HYPE", "XRP", "DOGE"];
    const result = await fixture([]).saveStrategyVersion({
      ownerId: "owner",
      request: {
        name: "Too many selectors",
        definition: {
          ...definition,
          observations: coins.map((coin) => ({ id: coin, kind: "price", field: "close", coin })),
          rules: {
            entryExit: coins.map((coin) => ({
              id: coin,
              condition: {
                kind: "compare",
                op: "gt",
                left: { kind: "observation", id: coin },
                right: ceiling,
              },
              action: { kind: "skip" },
            })),
          },
        },
      },
    });
    expect(result).toMatchObject({
      ok: false,
      error: "invalid_definition",
      issues: [
        expect.objectContaining({
          code: "candle_read_limit",
          ruleId: "DOGE",
          path: ["rules", "entryExit", 4, "condition", "left"],
        }),
      ],
    });
  });
});
