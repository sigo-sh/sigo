import { describe, expect, it } from "vitest";

import { compileStructuredStrategy } from "../../../domain/structured/compileDefinition";
import type { StructuredStrategyDefinition } from "../../../domain/structured/definition";
import { RICH_DEFINITION, TEMPLATE_DEFINITIONS } from "./__fixtures__/ruleDefinitions";
import { ruleDraftDefinition } from "./issues";
import { ruleEditorReducer, ruleEditorStateOf, type RuleEditorAction } from "./reducer";

const [, RSI_TEMPLATE] = TEMPLATE_DEFINITIONS[0]!;
const close = { kind: "observation", id: "close" } as const;

function saved(definition: StructuredStrategyDefinition, ...actions: RuleEditorAction[]) {
  const state = actions.reduce(ruleEditorReducer, ruleEditorStateOf(definition));
  const result = ruleDraftDefinition(state.draft);
  if (!result.ok) throw new Error(JSON.stringify(result.issues));
  expect(compileStructuredStrategy(result.definition)).toMatchObject({ ok: true });
  return result.definition;
}

const ruleOf = (definition: StructuredStrategyDefinition, id: string) =>
  [...definition.rules.entryExit, ...(definition.rules.exitManagement ?? [])].find(
    (rule) => rule.id === id,
  )!;

describe("从内置观察点挑一个新加条件", () => {
  it("单条件的规则加第二个条件：包成「全部满足」，阈值落成新参数（类型 / 范围取目录，标题由壳给）", () => {
    const definition = saved(RSI_TEMPLATE, {
      type: "addCondition",
      ruleId: "buy-dip",
      condition: {
        left: { kind: "builtin", entryId: "time.utcHour" },
        comparison: "lt",
        right: { kind: "value", text: "20", title: "Latest hour" },
      },
    });
    expect(ruleOf(definition, "buy-dip").condition).toEqual({
      kind: "and",
      conditions: [
        RSI_TEMPLATE.rules.entryExit[0]!.condition,
        {
          kind: "compare",
          op: "lt",
          left: { kind: "observation", id: "time-utcHour" },
          right: { kind: "parameter", id: "time-utcHour-threshold" },
        },
      ],
    });
    expect(definition.observations.at(-1)).toEqual({
      id: "time-utcHour",
      kind: "candle",
      field: "utcHour",
    });
    expect(definition.parameters.at(-1)).toEqual({
      id: "time-utcHour-threshold",
      title: "Latest hour",
      kind: "int",
      defval: 20,
      minval: 0,
      maxval: 23,
    });
  });

  it("同配置的观察点已存在就复用（指标的来源价格也复用）；壳没给标题时用目录项 id，重名追加序号", () => {
    const definition = saved(
      RSI_TEMPLATE,
      {
        type: "addCondition",
        ruleId: "buy-dip",
        condition: {
          left: { kind: "builtin", entryId: "price.close" },
          comparison: "crossAbove",
          right: {
            kind: "observation",
            choice: { kind: "builtin", entryId: "indicator.ema", settings: { length: "50" } },
          },
        },
      },
      {
        type: "addCondition",
        ruleId: "exit-recovery",
        condition: {
          left: { kind: "builtin", entryId: "indicator.ema", settings: { length: "50" } },
          comparison: "gt",
          right: { kind: "value", text: "100" },
        },
      },
      {
        type: "addCondition",
        ruleId: "exit-recovery",
        condition: {
          left: { kind: "builtin", entryId: "indicator.ema", settings: { length: "50" } },
          comparison: "lt",
          right: { kind: "value", text: "200" },
        },
      },
    );
    expect(definition.observations.map(({ id }) => id)).toEqual(["close", "rsi", "ema"]);
    expect(definition.observations[2]).toEqual({
      id: "ema",
      kind: "indicator",
      indicator: "ema",
      source: close,
      length: 50,
    });
    expect(definition.parameters.slice(3).map(({ id, title }) => [id, title])).toEqual([
      ["ema-threshold", "indicator.ema"],
      ["ema-threshold-2", "indicator.ema 2"],
    ]);
  });

  it("跨币 + 高周期 + 取前几根；自定义真假观察点「为真」可直接复用；取非", () => {
    const definition = saved(
      RICH_DEFINITION,
      {
        type: "addCondition",
        ruleId: "dip",
        condition: {
          left: {
            kind: "builtin",
            entryId: "indicator.rsi",
            settings: { coin: "ETH", interval: "4h", length: "7" },
          },
          barsAgo: "1",
          comparison: "gte",
          right: { kind: "parameter", parameterId: "oversold" },
        },
      },
      {
        type: "addCondition",
        ruleId: "dip",
        condition: {
          left: { kind: "existing", observationId: "trend" },
          comparison: "isTrue",
          negated: true,
        },
      },
    );
    expect(ruleOf(definition, "dip").condition).toMatchObject({
      kind: "and",
      conditions: [
        { kind: "compare", op: "lt" },
        {
          kind: "compare",
          op: "gte",
          left: { kind: "observation", id: "rsi-2", barsAgo: 1 },
          right: { kind: "parameter", id: "oversold" },
        },
        { kind: "not", condition: { kind: "true", observation: { id: "trend" } } },
      ],
    });
    expect(definition.observations.slice(-2)).toEqual([
      { id: "close-2", kind: "price", field: "close", coin: "ETH", interval: "4h" },
      {
        id: "rsi-2",
        kind: "indicator",
        indicator: "rsi",
        source: { kind: "observation", id: "close-2" },
        length: 7,
      },
    ]);
  });
});

describe("改已有条件", () => {
  it("调阈值 = 改该条件阈值参数的默认值", () => {
    const definition = saved(RSI_TEMPLATE, {
      type: "setThreshold",
      ruleId: "buy-dip",
      path: [],
      text: "27.5",
    });
    expect(definition.parameters.find(({ id }) => id === "oversold")?.defval).toBe(27.5);
  });

  it("比较方式在比较 / 穿越之间切换，两边不变", () => {
    const definition = saved(
      RSI_TEMPLATE,
      { type: "setComparison", ruleId: "buy-dip", path: [], comparison: "lte" },
      { type: "setComparison", ruleId: "exit-recovery", path: [], comparison: "crossBelow" },
    );
    expect(ruleOf(definition, "buy-dip").condition).toMatchObject({ kind: "compare", op: "lte" });
    expect(ruleOf(definition, "exit-recovery").condition).toMatchObject({
      kind: "cross",
      direction: "below",
      right: { kind: "parameter", id: "exit" },
    });
  });

  it("取非开关：包上 / 去掉 not；被 not 包着的条件照样能改", () => {
    const negated = saved(
      RICH_DEFINITION,
      { type: "setNegated", ruleId: "breakout", path: ["conditions", 1], negated: false },
      { type: "setNegated", ruleId: "breakout", path: ["conditions", 0], negated: true },
      { type: "setComparison", ruleId: "breakout", path: ["conditions", 0], comparison: "gt" },
    );
    expect(ruleOf(negated, "breakout").condition).toEqual({
      kind: "and",
      conditions: [
        {
          kind: "not",
          condition: {
            kind: "compare",
            op: "gt",
            left: close,
            right: { kind: "observation", id: "channel" },
          },
        },
        {
          kind: "compare",
          op: "gt",
          left: { kind: "observation", id: "funding" },
          right: { kind: "parameter", id: "funding-cap" },
        },
      ],
    });
  });

  it("全部满足 / 任一满足；取前几根（0 或留空 = 最新一根）", () => {
    const definition = saved(
      RICH_DEFINITION,
      { type: "setJoin", ruleId: "eth-alert", path: [], join: "and" },
      { type: "setBarsAgo", ruleId: "add-dip", path: [], side: "left", text: "3" },
      { type: "setBarsAgo", ruleId: "tighten", path: [], side: "left", text: "0" },
    );
    expect(ruleOf(definition, "eth-alert").condition).toMatchObject({ kind: "and" });
    expect(ruleOf(definition, "add-dip").condition).toMatchObject({ left: { barsAgo: 3 } });
    expect(ruleOf(definition, "tighten").condition).toMatchObject({ left: { id: "gain" } });
    expect(ruleOf(definition, "tighten").condition).not.toHaveProperty("left.barsAgo");
  });

  it("换掉一个条件 / 删掉一个条件：清掉因此没人用的观察点，起草时就有的参数留着", () => {
    const definition = saved(
      RICH_DEFINITION,
      {
        type: "replaceCondition",
        ruleId: "breakout",
        path: ["conditions", 1],
        condition: {
          left: { kind: "builtin", entryId: "position.hasPosition" },
          comparison: "eq",
          right: { kind: "value", text: "0", title: "Flat" },
        },
      },
      { type: "removeCondition", ruleId: "eth-alert", path: ["conditions", 1] },
    );
    expect(definition.observations.map(({ id }) => id)).not.toContain("funding");
    expect(definition.observations.map(({ id }) => id)).not.toContain("eth");
    expect(definition.parameters.map(({ id }) => id)).toEqual(
      expect.arrayContaining(["funding-cap", "eth-level", "position-hasPosition-threshold"]),
    );
    expect(ruleOf(definition, "eth-alert").condition).toEqual({
      kind: "or",
      conditions: [{ kind: "true", observation: { kind: "observation", id: "trend" } }],
    });
  });

  it("往被取反的组里加条件：加进组里，取反照旧罩着整组", () => {
    const definition = saved(
      RICH_DEFINITION,
      { type: "setNegated", ruleId: "eth-alert", path: [], negated: true },
      {
        type: "addCondition",
        ruleId: "eth-alert",
        into: [],
        condition: {
          left: { kind: "existing", observationId: "gain" },
          comparison: "gt",
          right: { kind: "parameter", parameterId: "gain" },
        },
      },
    );
    expect(ruleOf(definition, "eth-alert").condition).toMatchObject({
      kind: "not",
      condition: { kind: "or", conditions: [{}, {}, { left: { id: "gain" } }] },
    });
  });

  it("「为真」改成比较：新建阈值参数，标题由壳给", () => {
    const definition = saved(
      RICH_DEFINITION,
      {
        type: "setComparison",
        ruleId: "eth-alert",
        path: ["conditions", 0],
        comparison: "isTrue",
      },
      {
        type: "setComparison",
        ruleId: "quiet",
        path: [],
        comparison: "isTrue",
      },
      {
        type: "setComparison",
        ruleId: "quiet",
        path: [],
        comparison: "gte",
        title: "Latest hour",
      },
      { type: "setThreshold", ruleId: "quiet", path: [], text: "21" },
    );
    expect(ruleOf(definition, "quiet").condition).toEqual({
      kind: "compare",
      op: "gte",
      left: { kind: "observation", id: "hour" },
      right: { kind: "parameter", id: "hour-threshold" },
    });
    expect(definition.parameters.find(({ id }) => id === "hour-threshold")).toEqual({
      id: "hour-threshold",
      title: "Latest hour",
      kind: "int",
      defval: 21,
      minval: 0,
      maxval: 23,
    });
    // 起草时就有的 quiet-hour 没人用了也留着（运行配置还按标题认它），要删走 removeParameter
    expect(definition.parameters.map(({ id }) => id)).toContain("quiet-hour");
  });

  it("调阈值：参数别的规则也在用时只给这个条件复制一份；只有它在用就原地改", () => {
    const definition = saved(
      RICH_DEFINITION,
      { type: "setThreshold", ruleId: "add-dip", path: [], text: "25" },
      { type: "setThreshold", ruleId: "exit-dip", path: [], text: "75" },
    );
    expect(ruleOf(definition, "add-dip").condition).toMatchObject({
      right: { kind: "parameter", id: "oversold-2" },
    });
    expect(ruleOf(definition, "dip").condition).toMatchObject({
      right: { kind: "parameter", id: "oversold" },
    });
    expect(definition.parameters.find(({ id }) => id === "oversold")?.defval).toBe(30);
    expect(definition.parameters.find(({ id }) => id === "oversold-2")).toMatchObject({
      title: "Oversold level 2",
      defval: 25,
    });
    expect(definition.parameters.find(({ id }) => id === "overbought")?.defval).toBe(75);
  });

  it("从条件里改观察点设置（带 scope）：观察点与它绑的参数别处也在用时只给这一边复制", () => {
    const definition = saved(RICH_DEFINITION, {
      type: "setObservationSetting",
      observationId: "rsi",
      key: "length",
      value: "21",
      scope: { ruleId: "dip", path: [], side: "left" },
    });
    expect(ruleOf(definition, "dip").condition).toMatchObject({ left: { id: "rsi-2" } });
    expect(ruleOf(definition, "add-dip").condition).toMatchObject({ left: { id: "rsi" } });
    expect(definition.observations.find(({ id }) => id === "rsi-2")).toMatchObject({
      indicator: "rsi",
      length: { kind: "parameter", id: "length-2" },
    });
    expect(definition.parameters.find(({ id }) => id === "length")?.defval).toBe(14);
    expect(definition.parameters.find(({ id }) => id === "length-2")?.defval).toBe(21);
  });

  it("规则层级加条件、根是被取非的组：和新条件包成「全部满足」，新条件不落进 not 里", () => {
    const definition = saved(
      RICH_DEFINITION,
      { type: "setNegated", ruleId: "eth-alert", path: [], negated: true },
      {
        type: "addCondition",
        ruleId: "eth-alert",
        condition: {
          left: { kind: "existing", observationId: "gain" },
          comparison: "gt",
          right: { kind: "parameter", parameterId: "gain" },
        },
      },
    );
    expect(ruleOf(definition, "eth-alert").condition).toMatchObject({
      kind: "and",
      conditions: [
        { kind: "not", condition: { kind: "or" } },
        { kind: "compare", left: { id: "gain" } },
      ],
    });
  });

  it("观察点 ID 很长时阈值参数 ID 截前段，不超 64", () => {
    const long = "x".repeat(64);
    const definition = saved(
      {
        ...RSI_TEMPLATE,
        observations: [...RSI_TEMPLATE.observations, { id: long, kind: "price", field: "volume" }],
      },
      {
        type: "addCondition",
        ruleId: "buy-dip",
        condition: {
          left: { kind: "existing", observationId: long },
          comparison: "gt",
          right: { kind: "value", text: "1" },
        },
      },
      {
        type: "addCondition",
        ruleId: "exit-recovery",
        condition: {
          left: { kind: "existing", observationId: long },
          comparison: "gt",
          right: { kind: "value", text: "2" },
        },
      },
    );
    const ids = definition.parameters.slice(3).map(({ id }) => id);
    expect(ids).toEqual([`${"x".repeat(50)}-threshold`, `${"x".repeat(50)}-threshold-2`]);
  });

  it("删掉唯一的条件后规则没有条件，保存时报出来", () => {
    const state = ruleEditorReducer(ruleEditorStateOf(RSI_TEMPLATE), {
      type: "removeCondition",
      ruleId: "buy-dip",
      path: [],
    });
    expect(ruleDraftDefinition(state.draft)).toMatchObject({
      ok: false,
      issues: [
        expect.objectContaining({
          code: "empty_condition",
          target: expect.objectContaining({ ruleId: "buy-dip", area: "condition" }),
        }),
      ],
    });
  });

  it("改观察点设置：字面量长度直接改；绑着参数的长度改参数默认值；换来源价格", () => {
    const definition = saved(
      RICH_DEFINITION,
      { type: "setObservationSetting", observationId: "channel", key: "length", value: "30" },
      { type: "setObservationSetting", observationId: "rsi", key: "length", value: "21" },
      { type: "setObservationSetting", observationId: "rsi", key: "source", value: "high" },
    );
    expect(definition.observations.find(({ id }) => id === "channel")).toMatchObject({
      length: 30,
    });
    expect(definition.parameters.find(({ id }) => id === "length")?.defval).toBe(21);
    expect(definition.observations.find(({ id }) => id === "rsi")).toMatchObject({
      source: { kind: "observation", id: "high" },
    });
  });
});
