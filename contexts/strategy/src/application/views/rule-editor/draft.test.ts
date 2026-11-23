import { describe, expect, it } from "vitest";

import { compileStructuredStrategy } from "../../../domain/structured/compileDefinition";
import type {
  PinnedCustomObservation,
  StructuredStrategyDefinition,
} from "../../../domain/structured/definition";
import {
  RICH_DEFINITION,
  TAKE_PROFIT_MANAGEMENT_DEFINITION,
  TEMPLATE_DEFINITIONS,
  TREND_LIBRARY_ID,
} from "./__fixtures__/ruleDefinitions";
import { definitionInputOf } from "./draft";
import { ruleDraftDefinition, ruleIssuesOf } from "./issues";
import { ruleEditorReducer, ruleEditorStateOf } from "./reducer";
import { ruleEditorView } from "./view";

const DEFINITIONS = [
  ...TEMPLATE_DEFINITIONS,
  ["全部动作种类", RICH_DEFINITION],
  ["离场单管理改止盈", TAKE_PROFIT_MANAGEMENT_DEFINITION],
] as const;

describe("起草后不编辑：往返无损", () => {
  it.each(DEFINITIONS)("%s：夹具本身能过服务端编译", (_name, definition) => {
    expect(compileStructuredStrategy(definition)).toMatchObject({ ok: true });
  });

  it.each(DEFINITIONS)("%s", (_name, definition) => {
    const state = ruleEditorStateOf(definition);
    expect(ruleDraftDefinition(state.draft)).toEqual({ ok: true, definition });
    expect(ruleEditorView(state).dirty).toBe(false);
  });

  it("定义里的小数原样回到数值（不经浮点漂移、不出科学计数法）", () => {
    const definition = {
      ...RICH_DEFINITION,
      parameters: RICH_DEFINITION.parameters.map((parameter) =>
        parameter.id === "funding-cap" ? { ...parameter, defval: 1e-7 } : parameter,
      ),
    };
    const state = ruleEditorStateOf(definition);
    expect(state.draft.parameters.find(({ id }) => id === "funding-cap")?.defval).toBe("0.0000001");
    expect(ruleDraftDefinition(state.draft)).toEqual({ ok: true, definition });
  });
});

describe("起草的参数起点", () => {
  it("缺省用版本自己的默认值", () => {
    const [, rsi] = TEMPLATE_DEFINITIONS[0]!;
    const state = ruleEditorStateOf(rsi);
    expect(state.draft.parameters.map(({ defval }) => defval)).toEqual(["14", "30", "50"]);
  });

  it("传了运行配置的参数（按标题）就以它为起点，且不算改动；保存时它们成为新版本的默认值", () => {
    const [, rsi] = TEMPLATE_DEFINITIONS[0]!;
    const state = ruleEditorStateOf(rsi, {
      paramValues: { "Oversold level": 25, "Unknown title": 3, "Exit level": true },
    });
    expect(state.draft.parameters.map(({ defval }) => defval)).toEqual(["14", "25", "50"]);
    expect(ruleEditorView(state).dirty).toBe(false);
    const saved = ruleDraftDefinition(state.draft);
    expect(saved.ok && saved.definition.parameters[1]?.defval).toBe(25);
  });
});

describe("钉住副本口径同服务端", () => {
  const second: PinnedCustomObservation = {
    libraryId: "lib-second",
    revision: 1,
    name: "Second",
    description: "Another boolean observation.",
    output: "boolean",
    inputs: [],
    code: "return close.at(0) > close.at(1);",
  };
  const twoCopies: StructuredStrategyDefinition = {
    ...RICH_DEFINITION,
    observations: [
      ...RICH_DEFINITION.observations,
      { id: "second", kind: "custom", libraryId: "lib-second", revision: 1 },
    ],
    // 副本顺序与观察点顺序相反：交出去时按观察点顺序排
    customObservations: [second, ...(RICH_DEFINITION.customObservations ?? [])],
  };

  it("按 custom 观察点的顺序、同一修订一份；问题里副本下标按这份列表挂回观察点", () => {
    const state = ruleEditorStateOf(twoCopies);
    const input = definitionInputOf(state.draft) as StructuredStrategyDefinition;
    expect(input.customObservations?.map(({ libraryId }) => libraryId)).toEqual([
      TREND_LIBRARY_ID,
      "lib-second",
    ]);
    expect(
      ruleIssuesOf(state.draft, [
        { code: "invalid_custom_code", path: ["customObservations", 1, "code"], message: "x" },
      ])[0]?.target,
    ).toEqual({ kind: "observation", observationId: "second" });
  });

  it("删掉唯一引用它的规则（观察点随之清掉）后不再带这份副本", () => {
    const state = ruleEditorReducer(ruleEditorStateOf(RICH_DEFINITION), {
      type: "removeRule",
      ruleId: "eth-alert",
    });
    const result = ruleDraftDefinition(state.draft);
    expect(result.ok && result.definition).not.toHaveProperty("customObservations");
  });
});
