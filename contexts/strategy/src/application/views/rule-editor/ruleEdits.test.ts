import { describe, expect, it } from "vitest";

import type { StructuredStrategyDefinition } from "../../../domain/structured/definition";
import { RICH_DEFINITION, TEMPLATE_DEFINITIONS } from "./__fixtures__/ruleDefinitions";
import { ruleDraftDefinition } from "./issues";
import { ruleEditorReducer, ruleEditorStateOf, type RuleEditorAction } from "./reducer";
import { ruleEditorView } from "./view";

function edit(definition: StructuredStrategyDefinition, ...actions: RuleEditorAction[]) {
  return actions.reduce(ruleEditorReducer, ruleEditorStateOf(definition));
}

function saved(definition: StructuredStrategyDefinition, ...actions: RuleEditorAction[]) {
  const result = ruleDraftDefinition(edit(definition, ...actions).draft);
  if (!result.ok) throw new Error(JSON.stringify(result.issues));
  return result.definition;
}

const ids = (rules: readonly { readonly id: string }[] | undefined) => rules?.map(({ id }) => id);
const [, RSI_TEMPLATE] = TEMPLATE_DEFINITIONS[0]!;

describe("规则：开关、改名、组内排序、增删", () => {
  it("停用 / 重新启用一条规则", () => {
    const off = saved(RICH_DEFINITION, { type: "toggleRule", ruleId: "dip", enabled: false });
    expect(off.rules.entryExit.find(({ id }) => id === "dip")?.enabled).toBe(false);
    const state = edit(
      RICH_DEFINITION,
      { type: "toggleRule", ruleId: "exit-dip", enabled: true },
      { type: "toggleRule", ruleId: "exit-dip", enabled: false },
    );
    expect(ruleEditorView(state).dirty).toBe(false);
  });

  it("改名；清空名字即去掉名字", () => {
    const renamed = saved(
      RICH_DEFINITION,
      { type: "renameRule", ruleId: "dip", name: "Buy the dip" },
      { type: "renameRule", ruleId: "quiet", name: "  " },
    );
    expect(renamed.rules.entryExit.find(({ id }) => id === "dip")?.name).toBe("Buy the dip");
    expect(renamed.rules.entryExit.find(({ id }) => id === "quiet")).not.toHaveProperty("name");
  });

  it("组内拖动排序：移到指定位置，越界按两端算；两组互不影响", () => {
    const moved = saved(
      RICH_DEFINITION,
      { type: "moveRule", ruleId: "exit-dip", toIndex: 0 },
      { type: "moveRule", ruleId: "quiet", toIndex: 99 },
      { type: "moveRule", ruleId: "tighten", toIndex: 0 },
    );
    expect(ids(moved.rules.entryExit)).toEqual([
      "exit-dip",
      "breakout",
      "dip",
      "add-dip",
      "trim",
      "eth-alert",
      "quiet",
    ]);
    expect(ids(moved.rules.exitManagement)).toEqual(["tighten", "lock"]);
  });

  it("新加规则：两组 ID 不重复；没选动作、没有条件时保存不了", () => {
    const state = edit(
      RSI_TEMPLATE,
      { type: "addRule", group: "entryExit", at: 0 },
      { type: "addRule", group: "exitManagement" },
    );
    expect(ids(state.draft.rules.entryExit)).toEqual(["rule-1", "buy-dip", "exit-recovery"]);
    expect(ids(state.draft.rules.exitManagement)).toEqual(["rule-2"]);
    expect(ruleDraftDefinition(state.draft)).toMatchObject({ ok: false });
  });

  it("删规则：只删因此没人用的观察点；起草时就有的参数一律留着（运行配置还按标题认它）", () => {
    const definition: StructuredStrategyDefinition = {
      ...RSI_TEMPLATE,
      parameters: [
        ...RSI_TEMPLATE.parameters,
        { id: "spare", title: "Spare", kind: "int", defval: 1 },
      ],
      observations: [
        ...RSI_TEMPLATE.observations,
        { id: "volume", kind: "price", field: "volume" },
      ],
    };
    const removed = saved(definition, { type: "removeRule", ruleId: "exit-recovery" });
    expect(ids(removed.parameters)).toEqual(["length", "oversold", "exit", "spare"]);
    expect(ids(removed.observations)).toEqual(["close", "rsi", "volume"]);

    const both = edit(
      definition,
      { type: "removeRule", ruleId: "exit-recovery" },
      { type: "removeRule", ruleId: "buy-dip" },
    );
    expect(ids(both.draft.parameters)).toEqual(["length", "oversold", "exit", "spare"]);
    expect(ids(both.draft.observations)).toEqual(["volume"]);
  });

  it("本次新建的参数变成没人用就清掉", () => {
    const state = edit(
      RSI_TEMPLATE,
      {
        type: "addCondition",
        ruleId: "buy-dip",
        condition: {
          left: { kind: "builtin", entryId: "time.utcHour" },
          comparison: "lt",
          right: { kind: "value", text: "20", title: "Latest hour" },
        },
      },
      { type: "removeCondition", ruleId: "buy-dip", path: ["conditions", 1] },
    );
    expect(ids(state.draft.parameters)).toEqual(["length", "oversold", "exit"]);
    expect(ids(state.draft.observations)).toEqual(["close", "rsi"]);
  });

  it("显式删参数：只删没人用的；视图标出可删与后果（沿用旧运行配置会失败）", () => {
    const state = edit(RSI_TEMPLATE, { type: "removeRule", ruleId: "exit-recovery" });
    const exit = ruleEditorView(state).parameters.find(({ id }) => id === "exit");
    expect(exit).toMatchObject({
      uses: 0,
      removable: true,
      removeConsequence: "breaks_existing_run_configs",
    });
    expect(ruleEditorView(state).parameters.find(({ id }) => id === "oversold")).toMatchObject({
      removable: false,
      removeConsequence: null,
    });
    expect(ruleEditorReducer(state, { type: "removeParameter", parameterId: "oversold" })).toBe(
      state,
    );
    const removed = ruleEditorReducer(state, { type: "removeParameter", parameterId: "exit" });
    expect(ids(removed.draft.parameters)).toEqual(["length", "oversold"]);
  });

  it("原本就没人用的观察点还引用着的参数不删（否则留下坏引用）", () => {
    const definition: StructuredStrategyDefinition = {
      ...RSI_TEMPLATE,
      observations: [
        ...RSI_TEMPLATE.observations,
        {
          id: "ema-unused",
          kind: "indicator",
          indicator: "ema",
          source: { kind: "observation", id: "close" },
          length: { kind: "parameter", id: "length" },
        },
      ],
    };
    const removed = saved(
      definition,
      { type: "removeRule", ruleId: "exit-recovery" },
      { type: "removeRule", ruleId: "buy-dip" },
      { type: "addRule", group: "entryExit" },
      {
        type: "addCondition",
        ruleId: "rule-1",
        condition: {
          left: { kind: "builtin", entryId: "price.close" },
          comparison: "gt",
          right: { kind: "value", text: "1", title: "Floor" },
        },
      },
      { type: "setActionKind", ruleId: "rule-1", kind: "skip" },
    );
    expect(ids(removed.observations)).toEqual(["close", "ema-unused"]);
    expect(ids(removed.parameters)).toEqual(["length", "oversold", "exit", "close-threshold"]);
  });

  it("改回原样不算改动：显式启用的规则关了再开、没有离场单管理组时加了再删", () => {
    const explicit: StructuredStrategyDefinition = {
      ...RSI_TEMPLATE,
      rules: {
        entryExit: RSI_TEMPLATE.rules.entryExit.map((rule) => ({ ...rule, enabled: true })),
      },
    };
    const toggled = edit(
      explicit,
      { type: "toggleRule", ruleId: "buy-dip", enabled: false },
      { type: "toggleRule", ruleId: "buy-dip", enabled: true },
    );
    expect(ruleEditorView(toggled).dirty).toBe(false);
    const added = edit(
      RSI_TEMPLATE,
      { type: "addRule", group: "exitManagement" },
      { type: "removeRule", ruleId: "rule-1" },
    );
    expect(ruleEditorView(added).dirty).toBe(false);
  });

  it("放弃修改回到起草时；未知规则的编辑不改状态", () => {
    const state = edit(RICH_DEFINITION, { type: "removeRule", ruleId: "dip" });
    expect(ruleEditorView(state).dirty).toBe(true);
    expect(ruleEditorView(ruleEditorReducer(state, { type: "reset" })).dirty).toBe(false);
    expect(ruleEditorReducer(state, { type: "removeRule", ruleId: "nope" })).toBe(state);
  });
});
