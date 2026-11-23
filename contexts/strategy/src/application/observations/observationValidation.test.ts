import { describe, expect, it } from "vitest";

import {
  ABOVE_SMA_20,
  createObservation,
  observation,
  OWNER,
  parameter,
  rpcHarness,
} from "./__fixtures__/libraryRpc";

// 自定义观察点的静态校验与定义里的引用校验（SIG-202）：一次返回全部问题与位置，不创建策略或库条目。

describe("静态校验", () => {
  it("观察点代码与脚本同一套白名单，另外不许下单、碰 state / input、提前闭合函数；行列号相对代码", async () => {
    const rpc = rpcHarness();
    const result = await rpc.saveCustomObservation({
      ownerId: OWNER,
      request: {
        name: "Bad",
        description: "Tries everything that is not allowed.",
        output: "number",
        inputs: [{ name: "price", label: "Price", kind: "number" }],
        code: [
          "const now = Date.now();",
          "const noise = Math.random();",
          'strategy.entry("x", "long");',
          "state.count = 1;",
          'const n = input.int("N", 3);',
          "return inputs.missing + fetch;",
        ].join("\n"),
      },
    });
    expect(result).toMatchObject({ ok: false, error: "invalid_observation" });
    if (result.ok || result.error !== "invalid_observation") return;
    const at = (line: number) =>
      result.issues.filter((issue) => issue.line === line).map(({ message }) => message);
    expect(at(1).join()).toContain("Date");
    expect(at(2).join()).toContain("Math.random");
    expect(at(3).join()).toContain("strategy.entry");
    expect(at(4).join()).toContain("memory");
    expect(at(5).join()).toContain("cannot declare parameters");
    expect(at(6).join()).toContain("inputs.missing");
    expect(at(6).join()).toContain("fetch");
    expect(result.issues.every((issue) => issue.code === "invalid_code")).toBe(true);
    expect(await rpc.listCustomObservations({ ownerId: OWNER })).toEqual([]);

    for (const code of [
      'const s = strategy;\ns.entry("x", "long");\nreturn 1;',
      "const { entry } = strategy;\nreturn 1;",
      'const name = "entry";\nstrategy[name]("x", "long");\nreturn 1;',
      "return strategy.position_size > 0 ? strategy.equity : 0;",
    ]) {
      const aliased = await rpc.saveCustomObservation({
        ownerId: OWNER,
        request: { ...ABOVE_SMA_20, code },
      });
      expect(aliased).toMatchObject({
        ok: false,
        issues: expect.arrayContaining([
          expect.objectContaining({ message: expect.stringContaining("strategy") }),
        ]),
      });
    }
    const reads = await createObservation(rpc, {
      ...ABOVE_SMA_20,
      code: "return strategy.position_size !== 0 && strategy.position_avg_price > 0;",
    });
    expect(reads.reads).toEqual(["strategy"]);

    const escaped = await rpc.saveCustomObservation({
      ownerId: OWNER,
      request: {
        ...ABOVE_SMA_20,
        code: "return true;\n}\nfunction leak() {",
      },
    });
    expect(escaped).toMatchObject({
      ok: false,
      issues: [expect.objectContaining({ line: 3, message: expect.stringContaining("body") })],
    });
  });

  it("引用写错：库里没有、修订不存在、输入没绑或多绑、真假与数值用反，一次全部报出", async () => {
    const rpc = rpcHarness();
    const flag = await createObservation(rpc, ABOVE_SMA_20);
    const scaled = await createObservation(rpc, {
      name: "Scaled",
      description: "Scales a value.",
      output: "number",
      inputs: [
        { name: "value", label: "Value", kind: "number" },
        { name: "enabled", label: "Enabled", kind: "boolean" },
      ],
      code: "return inputs.enabled === true ? inputs.value * 2 : inputs.value;",
    });
    const missingId = crypto.randomUUID();
    const result = await rpc.saveStrategyVersion({
      ownerId: OWNER,
      request: {
        name: "Broken references",
        definition: {
          schemaVersion: 1,
          parameters: [{ id: "level", title: "Level", kind: "float", defval: 1 }],
          observations: [
            { id: "close", kind: "price", field: "close" },
            { id: "flag", kind: "custom", libraryId: flag.id },
            { id: "gone", kind: "custom", libraryId: missingId },
            { id: "old", kind: "custom", libraryId: flag.id, revision: 7 },
            {
              id: "scaled",
              kind: "custom",
              libraryId: scaled.id,
              inputs: { value: observation("flag"), extra: 1 },
            },
          ],
          rules: {
            entryExit: [
              {
                id: "r1",
                condition: {
                  kind: "and",
                  conditions: [
                    {
                      kind: "compare",
                      op: "gt",
                      left: observation("flag"),
                      right: parameter("level"),
                    },
                    { kind: "true", observation: observation("close") },
                  ],
                },
                action: { kind: "open", direction: "long", entryId: "long" },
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
          code: "unknown_custom_observation",
          path: ["observations", 2, "libraryId"],
        }),
        expect.objectContaining({
          code: "unknown_custom_observation",
          path: ["observations", 3, "libraryId"],
          message: expect.stringContaining("revision 7"),
        }),
        expect.objectContaining({
          code: "invalid_observation_type",
          path: ["observations", 4, "inputs", "value", "id"],
        }),
        expect.objectContaining({
          code: "unknown_input",
          path: ["observations", 4, "inputs", "extra"],
        }),
        expect.objectContaining({
          code: "missing_input",
          path: ["observations", 4, "inputs"],
          message: expect.stringContaining("enabled"),
        }),
        expect.objectContaining({
          code: "invalid_observation_type",
          ruleId: "r1",
          path: ["rules", "entryExit", 0, "condition", "conditions", 0, "left", "id"],
        }),
        expect.objectContaining({
          code: "invalid_observation_type",
          ruleId: "r1",
          path: ["rules", "entryExit", 0, "condition", "conditions", 1, "observation", "id"],
        }),
      ]),
    });
    expect(await rpc.listStrategies({ ownerId: OWNER })).toEqual([]);
  });

  it("指标不能算在真假型观察点上", async () => {
    const rpc = rpcHarness();
    const flag = await createObservation(rpc, ABOVE_SMA_20);
    const result = await rpc.saveStrategyVersion({
      ownerId: OWNER,
      request: {
        name: "Average of a flag",
        definition: {
          schemaVersion: 1,
          parameters: [{ id: "level", title: "Level", kind: "float", defval: 0.5 }],
          observations: [
            { id: "flag", kind: "custom", libraryId: flag.id },
            {
              id: "share",
              kind: "indicator",
              indicator: "sma",
              source: observation("flag"),
              length: 3,
            },
          ],
          rules: {
            entryExit: [
              {
                id: "r",
                condition: {
                  kind: "compare",
                  op: "gt",
                  left: observation("share"),
                  right: parameter("level"),
                },
                action: { kind: "open", direction: "long", entryId: "long" },
              },
            ],
          },
        },
      },
    });
    expect(result).toMatchObject({
      ok: false,
      issues: [
        expect.objectContaining({
          code: "invalid_observation_type",
          path: ["observations", 1, "source", "id"],
        }),
      ],
    });
  });

  it("自定义观察点互相引用成环时报循环", async () => {
    const rpc = rpcHarness();
    const passthrough = await createObservation(rpc, {
      name: "Pass",
      description: "Returns its input.",
      output: "number",
      inputs: [{ name: "value", label: "Value", kind: "number" }],
      code: "return inputs.value;",
    });
    const result = await rpc.saveStrategyVersion({
      ownerId: OWNER,
      request: {
        name: "Cycle",
        definition: {
          schemaVersion: 1,
          parameters: [{ id: "level", title: "Level", kind: "float", defval: 1 }],
          observations: [
            {
              id: "a",
              kind: "custom",
              libraryId: passthrough.id,
              inputs: { value: observation("b") },
            },
            {
              id: "b",
              kind: "custom",
              libraryId: passthrough.id,
              inputs: { value: observation("a") },
            },
          ],
          rules: {
            entryExit: [
              {
                id: "r",
                condition: {
                  kind: "compare",
                  op: "gt",
                  left: observation("a"),
                  right: parameter("level"),
                },
                action: { kind: "open", direction: "long", entryId: "long" },
              },
            ],
          },
        },
      },
    });
    expect(result).toMatchObject({
      ok: false,
      issues: [
        expect.objectContaining({
          code: "observation_cycle",
          path: ["observations", 1, "inputs", "value", "id"],
        }),
      ],
    });
  });
});
