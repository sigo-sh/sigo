import { describe, expect, it } from "vitest";

import type { StructuredStrategyDefinition } from "../../../domain/structured/definition";
import { RICH_DEFINITION, TEMPLATE_DEFINITIONS } from "./__fixtures__/ruleDefinitions";
import { ruleDraftDefinition, ruleIssuesOf } from "./issues";
import { ruleEditorReducer, ruleEditorStateOf, type RuleEditorAction } from "./reducer";
import { ruleEditorView } from "./view";

const [, RSI_TEMPLATE] = TEMPLATE_DEFINITIONS[0]!;

function edit(definition: StructuredStrategyDefinition, ...actions: RuleEditorAction[]) {
  return actions.reduce(ruleEditorReducer, ruleEditorStateOf(definition));
}

const codes = (issues: readonly { readonly code: string }[]) => issues.map(({ code }) => code);

describe("草稿检查：数字、缺动作、空条件", () => {
  it("空值与非数字都报在字段上（挡 NaN），形状校验在同一处的问题不重复", () => {
    const state = edit(
      RICH_DEFINITION,
      { type: "setActionNumber", ruleId: "dip", field: "size", text: "" },
      { type: "setActionNumber", ruleId: "trim", field: "reducePercent", text: "abc" },
      { type: "setThreshold", ruleId: "quiet", path: [], text: "1e3" },
    );
    const result = ruleDraftDefinition(state.draft);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues).toEqual([
      expect.objectContaining({
        code: "invalid_number",
        path: ["parameters", 7, "defval"],
        target: { kind: "parameter", parameterId: "quiet-hour" },
      }),
      expect.objectContaining({
        code: "missing_value",
        target: {
          kind: "rule",
          group: "entryExit",
          ruleId: "dip",
          area: "action",
          field: "size",
        },
      }),
      expect.objectContaining({
        code: "invalid_number",
        target: {
          kind: "rule",
          group: "entryExit",
          ruleId: "trim",
          area: "action",
          field: "reducePercent",
        },
      }),
    ]);
  });

  it("超出 number 范围的输入（会变 Infinity）同样按非数字报", () => {
    const state = edit(RSI_TEMPLATE, {
      type: "setParameter",
      parameterId: "oversold",
      text: "9".repeat(400),
    });
    expect(ruleEditorView(state).issues).toEqual([
      expect.objectContaining({
        code: "invalid_number",
        target: { kind: "parameter", parameterId: "oversold" },
      }),
    ]);
  });

  it("新规则没选动作、没有条件；失败态列出全部问题（含组级的「至少启用一条」）", () => {
    const state = edit(
      RSI_TEMPLATE,
      { type: "toggleRule", ruleId: "buy-dip", enabled: false },
      { type: "toggleRule", ruleId: "exit-recovery", enabled: false },
      { type: "addRule", group: "exitManagement" },
    );
    const view = ruleEditorView(state);
    expect(view.issues.map(({ code, target }) => [code, target])).toEqual([
      [
        "empty_condition",
        {
          kind: "rule",
          group: "exitManagement",
          ruleId: "rule-1",
          area: "condition",
          conditionPath: [],
        },
      ],
      [
        "missing_action",
        { kind: "rule", group: "exitManagement", ruleId: "rule-1", area: "action" },
      ],
      ["no_enabled_rules", { kind: "group", group: "entryExit" }],
    ]);
    expect(view.groups[1]?.rules[0]?.issues.map(({ code }) => code)).toEqual([
      "empty_condition",
      "missing_action",
    ]);
    expect(view.groups[0]?.issues.map(({ code }) => code)).toEqual(["no_enabled_rules"]);
  });
});

describe("仓位指向", () => {
  it("平仓 / 加仓 / 减仓指向没有开仓动作的 entry ID：草稿检查报 unknown_entry（平仓也报），同处不重复", () => {
    const state = edit(
      RICH_DEFINITION,
      { type: "setEntryId", ruleId: "exit-dip", entryId: "gone" },
      { type: "setEntryId", ruleId: "trim", entryId: "gone" },
    );
    expect(
      ruleEditorView(state).issues.map(({ code, target }) => [
        code,
        target.kind === "rule"
          ? [target.ruleId, target.area === "action" ? target.field : null]
          : null,
      ]),
    ).toEqual([
      ["unknown_entry", ["trim", "entryId"]],
      ["unknown_entry", ["exit-dip", "entryId"]],
    ]);
  });
});

describe("校验问题挂回规则", () => {
  it("动作字段：止损相对谁、分批止盈合计", () => {
    const state = edit(
      RICH_DEFINITION,
      { type: "setActionNumber", ruleId: "breakout", field: "tierQty", tier: 1, text: "60" },
      { type: "setStopReference", ruleId: "breakout", reference: "signalClose" },
    );
    const breakout = ruleEditorView(state).groups[0]?.rules.find(({ id }) => id === "breakout");
    const target = (field: string) => ({
      kind: "rule",
      group: "entryExit",
      ruleId: "breakout",
      area: "action",
      field,
    });
    expect(breakout?.issues.map(({ code, target }) => [code, target])).toEqual([
      ["incompatible_stop_reference", target("stopReference")],
      ["take_profit_tier_total", target("takeProfitTiers")],
    ]);
  });

  it("参数上的问题同时挂到用它的规则", () => {
    const state = edit(RSI_TEMPLATE, { type: "setParameter", parameterId: "oversold", text: "80" });
    const view = ruleEditorView(state);
    expect(view.issues).toEqual([
      expect.objectContaining({
        code: "invalid_default",
        target: { kind: "parameter", parameterId: "oversold" },
      }),
    ]);
    expect(view.groups[0]?.rules.map(({ id, issues }) => [id, codes(issues)])).toEqual([
      ["buy-dip", ["invalid_default"]],
      ["exit-recovery", []],
    ]);
  });

  it("条件路径：组里第几个、被 not 包着时指到 not；左右两边", () => {
    const issues = ruleIssuesOf(edit(RICH_DEFINITION).draft, [
      {
        code: "unknown_observation",
        path: ["rules", "entryExit", 1, "condition", "conditions", 1, "condition", "left", "id"],
        ruleId: "breakout",
        message: "Unknown observation",
      },
      {
        code: "invalid_observation_type",
        path: ["rules", "entryExit", 5, "condition", "conditions", 1, "right"],
        ruleId: "eth-alert",
        message: "x",
      },
    ]);
    expect(issues.map(({ target }) => target)).toEqual([
      {
        kind: "rule",
        group: "entryExit",
        ruleId: "breakout",
        area: "condition",
        conditionPath: ["conditions", 1],
        side: "left",
      },
      {
        kind: "rule",
        group: "entryExit",
        ruleId: "eth-alert",
        area: "condition",
        conditionPath: ["conditions", 1],
        side: "right",
      },
    ]);
  });
});

describe("服务端 422 的问题走同一映射", () => {
  it("serverRejected 的问题进视图；草稿一改就作废", () => {
    const rejected = ruleEditorReducer(edit(RICH_DEFINITION), {
      type: "serverRejected",
      issues: [
        {
          code: "unknown_custom_observation",
          path: ["observations", 8, "libraryId"],
          message: 'Custom observation "lib-trend" revision 2 is not in your observation library',
        },
        {
          code: "definition_too_large",
          path: [],
          message: "Definition is too large or nested too deeply",
        },
      ],
    });
    const view = ruleEditorView(rejected);
    expect(view.issues.map(({ code, target }) => [code, target])).toEqual([
      ["unknown_custom_observation", { kind: "observation", observationId: "trend" }],
      ["definition_too_large", { kind: "definition" }],
    ]);
    expect(
      view.groups[0]?.rules.find(({ id }) => id === "eth-alert")?.issues.map(({ code }) => code),
    ).toEqual(["unknown_custom_observation"]);
    const edited = ruleEditorReducer(rejected, { type: "renameRule", ruleId: "dip", name: "Dip" });
    expect(ruleEditorView(edited).issues).toEqual([]);
  });
});
