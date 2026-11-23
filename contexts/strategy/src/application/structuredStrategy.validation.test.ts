import { DatabaseSync } from "node:sqlite";
import { runInThisContext } from "node:vm";

import { describe, expect, it } from "vitest";

import { createInProcessStrategyRpc } from "../testing/inProcessStrategyRpc";

const close = { kind: "observation", id: "close" } as const;
const rule = {
  id: "entry",
  condition: { kind: "compare", op: "eq", left: close, right: close },
  action: { kind: "skip" },
};
const definition = {
  schemaVersion: 1,
  observations: [{ id: "close", kind: "price", field: "close" }],
  rules: { entryExit: [rule] },
  parameters: [],
};

function save(input: unknown) {
  const rpc = createInProcessStrategyRpc({
    openDatabase: () => new DatabaseSync(":memory:"),
    evaluate: (source, filename) => runInThisContext(source, { filename }),
  });
  return rpc.saveStrategyVersion({
    ownerId: "owner",
    request: { name: "Rules", definition: input },
  });
}

describe("结构化策略保存边界", () => {
  it.each([
    ["空规则组", []],
    ["全部已停用", [{ ...rule, enabled: false }]],
  ])("%s时至少启用一条规则", async (_name, entryExit) => {
    expect(await save({ ...definition, rules: { entryExit } })).toMatchObject({
      ok: false,
      error: "invalid_definition",
      issues: [{ code: "no_enabled_rules", path: ["rules", "entryExit"] }],
    });
  });

  it("按各指标保留的最远偏移合计，200 个历史值可保存，201 个被拒", async () => {
    const withHistory = (secondOffset: number) => ({
      ...definition,
      observations: [
        ...definition.observations,
        { id: "rsi", kind: "indicator", indicator: "rsi", source: close, length: 14 },
        { id: "ema", kind: "indicator", indicator: "ema", source: close, length: 20 },
      ],
      rules: {
        entryExit: [
          {
            ...rule,
            condition: {
              kind: "compare",
              op: "gt",
              left: { kind: "observation", id: "rsi", barsAgo: 120 },
              right: { kind: "observation", id: "ema", barsAgo: secondOffset },
            },
          },
        ],
      },
    });

    expect(await save(withHistory(80))).toMatchObject({ ok: true });
    expect(await save(withHistory(81))).toMatchObject({
      ok: false,
      error: "invalid_definition",
      issues: [{ code: "indicator_lookback_limit", path: ["observations"] }],
    });
  });

  it("百分比限价与止损参数显示 0.01–99.99，向有利方向加价的止盈没有上限", async () => {
    const param = (id: string) => ({ kind: "parameter", id });
    const percent = (id: string) => ({ kind: "percent", value: param(id) });
    const result = await save({
      ...definition,
      parameters: [
        { id: "limit", title: "Limit", kind: "float", defval: 1 },
        { id: "stop", title: "Stop", kind: "float", defval: 2 },
        { id: "target", title: "Target", kind: "float", defval: 4 },
      ],
      rules: {
        entryExit: [
          {
            ...rule,
            action: {
              kind: "open",
              direction: "long",
              entryId: "long",
              limitPrice: percent("limit"),
              exit: { id: "exit", stopLoss: percent("stop"), takeProfit: percent("target") },
            },
          },
        ],
      },
    });
    if (!result.ok) throw new Error(JSON.stringify(result));
    expect(result.version.params).toEqual([
      { title: "Limit", kind: "float", defval: 1, minval: 0.01, maxval: 99.99 },
      { title: "Stop", kind: "float", defval: 2, minval: 0.01, maxval: 99.99 },
      { title: "Target", kind: "float", defval: 4, minval: 0.01 },
    ]);
  });

  it.each([
    [{ limitPrice: { kind: "percent", value: 2, reference: "signalClose" } }, ["limitPrice"]],
    [
      { exit: { id: "exit", stopLoss: { kind: "price", value: 100, reference: "signalClose" } } },
      ["exit", "stopLoss"],
    ],
    [
      { exit: { id: "exit", takeProfit: { kind: "percent", value: 2, reference: "signalClose" } } },
      ["exit", "takeProfit"],
    ],
  ])("百分比止损专用的 reference 放错位置时指出字段 $1", async (fields, path) => {
    const result = await save({
      ...definition,
      rules: {
        entryExit: [
          { ...rule, action: { kind: "open", direction: "long", entryId: "long", ...fields } },
        ],
      },
    });
    expect(result).toMatchObject({
      ok: false,
      error: "invalid_definition",
      issues: [
        {
          code: "unknown_field",
          path: ["rules", "entryExit", 0, "action", ...path, "reference"],
          ruleId: "entry",
        },
      ],
    });
  });

  it.each([
    ["limitPrice", { limitPrice: { kind: "percent", value: 2 } }],
    ["triggerPrice", { triggerPrice: { kind: "percent", value: 2 } }],
    [
      "limitPrice 与 triggerPrice",
      {
        limitPrice: { kind: "percent", value: 2 },
        triggerPrice: { kind: "percent", value: 2 },
      },
    ],
  ])("拒绝在带 %s 的入场单上使用信号收盘价止损", async (_, entryPrices) => {
    const result = await save({
      ...definition,
      rules: {
        entryExit: [
          {
            ...rule,
            action: {
              kind: "open",
              direction: "long",
              entryId: "long",
              size: { kind: "risk", value: 1 },
              ...entryPrices,
              exit: {
                id: "stop",
                stopLoss: { kind: "percent", value: 1, reference: "signalClose" },
              },
            },
          },
        ],
      },
    });
    expect(result).toMatchObject({
      ok: false,
      error: "invalid_definition",
      issues: [
        {
          code: "incompatible_stop_reference",
          path: ["rules", "entryExit", 0, "action", "exit", "stopLoss", "reference"],
          ruleId: "entry",
          message:
            'Stop loss reference "signalClose" requires a market entry. Remove limitPrice and triggerPrice, or omit reference.',
        },
      ],
    });
  });

  it("布林倍数的字面量及参数默认值必须大于零", async () => {
    const bands = {
      kind: "indicator",
      indicator: "bb",
      source: close,
      length: 20,
      output: "upper",
    };
    const result = await save({
      ...definition,
      parameters: [{ id: "mult", title: "Multiplier", kind: "float", defval: 0 }],
      observations: [
        ...definition.observations,
        { ...bands, id: "literal", mult: -1 },
        { ...bands, id: "parameter", mult: { kind: "parameter", id: "mult" } },
      ],
    });
    expect(result).toMatchObject({
      ok: false,
      error: "invalid_definition",
      issues: [
        { code: "invalid_value", path: ["observations", 1, "mult"] },
        { code: "invalid_parameter", path: ["observations", 2, "mult"] },
      ],
    });
  });
});
