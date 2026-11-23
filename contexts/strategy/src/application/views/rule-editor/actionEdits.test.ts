import { describe, expect, it } from "vitest";

import { compileStructuredStrategy } from "../../../domain/structured/compileDefinition";
import type { StructuredStrategyDefinition } from "../../../domain/structured/definition";
import { validateStructuredStrategyCore } from "../../../domain/structured/validateDefinitionCore";
import {
  RICH_DEFINITION,
  TAKE_PROFIT_MANAGEMENT_DEFINITION,
  TEMPLATE_DEFINITIONS,
} from "./__fixtures__/ruleDefinitions";
import { ruleDraftDefinition } from "./issues";
import { ruleEditorReducer, ruleEditorStateOf, type RuleEditorAction } from "./reducer";

const [, RSI_TEMPLATE] = TEMPLATE_DEFINITIONS[0]!;

/** 编辑 → 草稿出定义 → 客户端 core 校验通过 → 服务端编译入口也通过（两边口径一致）。 */
function saved(definition: StructuredStrategyDefinition, ...actions: RuleEditorAction[]) {
  const state = actions.reduce(ruleEditorReducer, ruleEditorStateOf(definition));
  const result = ruleDraftDefinition(state.draft);
  if (!result.ok) throw new Error(JSON.stringify(result.issues));
  expect(validateStructuredStrategyCore(result.definition)).toMatchObject({ ok: true });
  expect(compileStructuredStrategy(result.definition)).toMatchObject({ ok: true });
  return result.definition;
}

const actionOf = (definition: StructuredStrategyDefinition, ruleId: string) =>
  [...definition.rules.entryExit, ...(definition.rules.exitManagement ?? [])].find(
    ({ id }) => id === ruleId,
  )?.action;

/** 新加一条以「RSI 低于超卖线」为条件的规则（动作待选）。 */
const newEntryRule: readonly RuleEditorAction[] = [
  { type: "addRule", group: "entryExit" },
  {
    type: "addCondition",
    ruleId: "rule-1",
    condition: {
      left: { kind: "existing", observationId: "rsi" },
      comparison: "lt",
      right: { kind: "parameter", parameterId: "oversold" },
    },
  },
];

describe("进出场动作：选种类 + 填表单", () => {
  it("开仓：方向、按风险定仓、突破 + 限价（stop-limit）、止损 / 分批止盈 / 追踪止损、附带通知", () => {
    const definition = saved(
      RSI_TEMPLATE,
      ...newEntryRule,
      { type: "setActionKind", ruleId: "rule-1", kind: "open" },
      { type: "setDirection", ruleId: "rule-1", direction: "short" },
      { type: "setSizeKind", ruleId: "rule-1", kind: "risk" },
      { type: "setActionNumber", ruleId: "rule-1", field: "size", text: "1.5" },
      { type: "setEntryType", ruleId: "rule-1", entryType: "stopLimit" },
      { type: "setActionNumber", ruleId: "rule-1", field: "triggerPrice", text: "0.5" },
      { type: "setActionNumber", ruleId: "rule-1", field: "limitPrice", text: "0.2" },
      { type: "setExitOrder", ruleId: "rule-1", order: "stopLoss", on: true },
      { type: "setActionNumber", ruleId: "rule-1", field: "stopLoss", text: "3" },
      { type: "setTakeProfitMode", ruleId: "rule-1", mode: "steps" },
      { type: "setActionNumber", ruleId: "rule-1", field: "tierLevel", tier: 0, text: "2" },
      { type: "setActionNumber", ruleId: "rule-1", field: "tierQty", tier: 0, text: "40" },
      { type: "addTier", ruleId: "rule-1" },
      { type: "setLevelKind", ruleId: "rule-1", field: "tierLevel", tier: 1, kind: "price" },
      { type: "setActionNumber", ruleId: "rule-1", field: "tierLevel", tier: 1, text: "80000" },
      { type: "setActionNumber", ruleId: "rule-1", field: "tierQty", tier: 1, text: "60" },
      { type: "setExitOrder", ruleId: "rule-1", order: "trailingStop", on: true },
      { type: "setActionNumber", ruleId: "rule-1", field: "trailingDistance", text: "1" },
      { type: "setTrailingActivation", ruleId: "rule-1", on: true },
      { type: "setActionNumber", ruleId: "rule-1", field: "trailingActivation", text: "2" },
      { type: "setNotify", ruleId: "rule-1", notify: true },
    );
    // 模板里已有 entry ID "long"：新开仓取不重复的 ID；改方向不改 ID（加仓 / 平仓按 ID 认仓位）
    expect(actionOf(definition, "rule-1")).toEqual({
      kind: "open",
      direction: "short",
      entryId: "long-2",
      notify: true,
      size: { kind: "risk", value: 1.5 },
      triggerPrice: { kind: "percent", value: 0.5 },
      limitPrice: { kind: "percent", value: 0.2 },
      exit: {
        id: "long-2-exit",
        stopLoss: { kind: "percent", value: 3 },
        takeProfitTiers: [
          { level: { kind: "percent", value: 2 }, qtyPercent: 40 },
          { level: { kind: "price", value: 80000 }, qtyPercent: 60 },
        ],
        trailingStop: {
          distance: { kind: "percent", value: 1 },
          activationPrice: { kind: "percent", value: 2 },
        },
      },
    });
  });

  it("开仓：市价 + signalClose 止损 + 单档止盈；开仓数量缺省（不写 size）", () => {
    const definition = saved(
      RSI_TEMPLATE,
      ...newEntryRule,
      { type: "setActionKind", ruleId: "rule-1", kind: "open" },
      { type: "setExitOrder", ruleId: "rule-1", order: "stopLoss", on: true },
      { type: "setActionNumber", ruleId: "rule-1", field: "stopLoss", text: "2" },
      { type: "setStopReference", ruleId: "rule-1", reference: "signalClose" },
      { type: "setTakeProfitMode", ruleId: "rule-1", mode: "one" },
      { type: "setActionNumber", ruleId: "rule-1", field: "takeProfit", text: "4" },
    );
    expect(actionOf(definition, "rule-1")).toEqual({
      kind: "open",
      direction: "long",
      entryId: "long-2",
      exit: {
        id: "long-2-exit",
        stopLoss: { kind: "percent", value: 2, reference: "signalClose" },
        takeProfit: { kind: "percent", value: 4 },
      },
    });
  });

  it("加仓 / 减仓 / 平仓：选要管的那笔仓位（开仓动作的 entry ID）", () => {
    const definition = saved(
      RICH_DEFINITION,
      ...newEntryRule,
      { type: "setActionKind", ruleId: "rule-1", kind: "add" },
      { type: "setEntryId", ruleId: "rule-1", entryId: "breakout" },
      { type: "setSizeKind", ruleId: "rule-1", kind: "fixed" },
      { type: "setActionNumber", ruleId: "rule-1", field: "size", text: "0.01" },
      { type: "setActionNumber", ruleId: "rule-1", field: "maxAdds", text: "5" },
      { type: "setActionNumber", ruleId: "add-dip", field: "maxAdds", text: "" },
      { type: "setActionNumber", ruleId: "trim", field: "reducePercent", text: "25" },
      { type: "setEntryId", ruleId: "exit-dip", entryId: "breakout" },
    );
    expect(actionOf(definition, "rule-1")).toEqual({
      kind: "add",
      entryId: "breakout",
      size: { kind: "fixed", value: 0.01 },
      maxAdds: 5,
    });
    expect(actionOf(definition, "add-dip")).toEqual({
      kind: "add",
      entryId: "dip",
      size: { kind: "cash", value: 500 },
    });
    expect(actionOf(definition, "trim")).toMatchObject({ kind: "reduce", percent: 25 });
    expect(actionOf(definition, "exit-dip")).toMatchObject({ kind: "close", entryId: "breakout" });
  });

  it("减仓 / 平仓 / 跳过 / 只通知：换种类时保留 entry ID 与通知", () => {
    const reduce = saved(
      RSI_TEMPLATE,
      { type: "setNotify", ruleId: "exit-recovery", notify: true },
      { type: "setActionKind", ruleId: "exit-recovery", kind: "reduce" },
      { type: "setActionNumber", ruleId: "exit-recovery", field: "reducePercent", text: "100" },
    );
    expect(actionOf(reduce, "exit-recovery")).toEqual({
      kind: "reduce",
      entryId: "long",
      percent: 100,
      notify: true,
    });
    const others = saved(
      RICH_DEFINITION,
      { type: "setActionKind", ruleId: "trim", kind: "close" },
      { type: "setNotify", ruleId: "breakout", notify: true },
      { type: "setActionKind", ruleId: "breakout", kind: "skip" },
      { type: "setActionKind", ruleId: "quiet", kind: "notify" },
      { type: "setActionKind", ruleId: "eth-alert", kind: "skip" },
    );
    expect(actionOf(others, "trim")).toEqual({ kind: "close", entryId: "dip" });
    expect(actionOf(others, "breakout")).toEqual({ kind: "skip", notify: true });
    expect(actionOf(others, "quiet")).toEqual({ kind: "notify" });
    expect(actionOf(others, "eth-alert")).toEqual({ kind: "skip" });
  });

  it("绑着参数的动作数值：改参数默认值", () => {
    const definition = saved(RICH_DEFINITION, {
      type: "setActionNumber",
      ruleId: "breakout",
      field: "stopLoss",
      text: "4",
    });
    expect(definition.parameters.find(({ id }) => id === "stop")?.defval).toBe(4);
    expect(actionOf(definition, "breakout")).toMatchObject({
      exit: { stopLoss: { kind: "percent", value: { kind: "parameter", id: "stop" } } },
    });
  });

  it("关掉全部离场单就不带 exit；删档删到没有即关分批止盈", () => {
    const definition = saved(
      RICH_DEFINITION,
      { type: "setExitOrder", ruleId: "dip", order: "stopLoss", on: false },
      { type: "setTakeProfitMode", ruleId: "dip", mode: "off" },
      { type: "removeTier", ruleId: "breakout", tier: 1 },
      { type: "removeTier", ruleId: "breakout", tier: 0 },
      { type: "setEntryType", ruleId: "breakout", entryType: "market" },
    );
    expect(actionOf(definition, "dip")).not.toHaveProperty("exit");
    expect(actionOf(definition, "breakout")).not.toHaveProperty("exit.takeProfitTiers");
    expect(actionOf(definition, "breakout")).not.toHaveProperty("triggerPrice");
    expect(actionOf(definition, "breakout")).not.toHaveProperty("limitPrice");
  });
});

describe("换单位：旧数值不带到新单位", () => {
  const fieldIssues = (state: ReturnType<typeof ruleEditorStateOf>) => {
    const result = ruleDraftDefinition(state.draft);
    return result.ok
      ? []
      : result.issues.map(({ code, target }) => [
          code,
          target.kind === "rule" ? target.ruleId : null,
          target.kind === "rule" && target.area === "action" ? target.field : null,
        ]);
  };

  it("仓位写法换了（含风险 % ↔ 权益 %）、价位价格 ↔ 百分比换了：值清空，保存前逼用户重填", () => {
    const state = [
      { type: "setSizeKind", ruleId: "add-dip", kind: "fixed" },
      { type: "setSizeKind", ruleId: "dip", kind: "fixed" },
      { type: "setSizeKind", ruleId: "breakout", kind: "percent_of_equity" },
      { type: "setLevelKind", ruleId: "breakout", field: "trailingDistance", kind: "price" },
      { type: "setLevelKind", ruleId: "dip", field: "takeProfit", kind: "percent" },
    ] as const;
    const edited = state.reduce<ReturnType<typeof ruleEditorStateOf>>(
      ruleEditorReducer,
      ruleEditorStateOf(RICH_DEFINITION),
    );
    expect(fieldIssues(edited)).toEqual([
      ["missing_value", "breakout", "size"],
      ["missing_value", "breakout", "trailingDistance"],
      ["missing_value", "dip", "size"],
      ["missing_value", "dip", "takeProfit"],
      ["missing_value", "add-dip", "size"],
    ]);
  });

  it("绑着参数的价位换单位：换成空字面量，参数（起草时就有）留着、没人用了", () => {
    const state = ruleEditorReducer(ruleEditorStateOf(RICH_DEFINITION), {
      type: "setLevelKind",
      ruleId: "breakout",
      field: "stopLoss",
      kind: "price",
    });
    expect(fieldIssues(state)).toEqual([["missing_value", "breakout", "stopLoss"]]);
    expect(state.draft.parameters.map(({ id }) => id)).toContain("stop");
  });

  it("写法没变不算改动", () => {
    const state = ruleEditorStateOf(RICH_DEFINITION);
    expect(
      ruleEditorReducer(state, { type: "setSizeKind", ruleId: "dip", kind: "percent_of_equity" }),
    ).toBe(state);
    expect(
      ruleEditorReducer(state, {
        type: "setLevelKind",
        ruleId: "dip",
        field: "takeProfit",
        kind: "price",
      }),
    ).toBe(state);
  });
});

describe("写时复制：在一条规则上改共用的参数，别的规则不跟着变", () => {
  it("动作数值绑着的参数被两条规则用：只给这一条复制一份", () => {
    const shared: StructuredStrategyDefinition = {
      ...RICH_DEFINITION,
      rules: {
        ...RICH_DEFINITION.rules,
        entryExit: RICH_DEFINITION.rules.entryExit.map((rule) =>
          rule.id === "dip" && rule.action.kind === "open"
            ? {
                ...rule,
                action: {
                  ...rule.action,
                  exit: {
                    id: "dip-exit",
                    stopLoss: { kind: "percent", value: { kind: "parameter", id: "stop" } },
                  },
                },
              }
            : rule,
        ),
      },
    };
    const definition = saved(shared, {
      type: "setActionNumber",
      ruleId: "dip",
      field: "stopLoss",
      text: "4",
    });
    expect(actionOf(definition, "dip")).toMatchObject({
      exit: { stopLoss: { value: { kind: "parameter", id: "stop-2" } } },
    });
    expect(actionOf(definition, "breakout")).toMatchObject({
      exit: { stopLoss: { value: { kind: "parameter", id: "stop" } } },
    });
    expect(definition.parameters.filter(({ id }) => id.startsWith("stop"))).toEqual([
      { id: "stop", title: "Stop loss %", kind: "float", defval: 3, minval: 0.1, maxval: 50 },
      { id: "stop-2", title: "Stop loss % 2", kind: "float", defval: 4, minval: 0.1, maxval: 50 },
    ]);
  });
});

describe("离场单管理动作", () => {
  it("移动止损：保本 / 有利一侧 / 不利一侧", () => {
    const definition = saved(
      RICH_DEFINITION,
      { type: "setMoveStopTo", ruleId: "lock", to: "loss" },
      { type: "setActionNumber", ruleId: "lock", field: "moveStop", text: "1.5" },
      { type: "setMoveStopTo", ruleId: "tighten", to: "breakeven" },
    );
    expect(actionOf(definition, "lock")).toEqual({
      kind: "moveStop",
      to: { kind: "percent", side: "loss", value: 1.5 },
    });
    expect(actionOf(definition, "tighten")).toEqual({
      kind: "moveStop",
      to: { kind: "breakeven" },
    });
  });

  it("改止盈价；新加一条离场单管理规则从移动止损换成改止盈", () => {
    const definition = saved(
      TAKE_PROFIT_MANAGEMENT_DEFINITION,
      { type: "setActionNumber", ruleId: "stretch", field: "moveTakeProfit", text: "9" },
      { type: "addRule", group: "exitManagement" },
      {
        type: "addCondition",
        ruleId: "rule-1",
        condition: {
          left: { kind: "existing", observationId: "gain" },
          comparison: "gte",
          right: { kind: "value", text: "3", title: "Gain" },
        },
      },
      { type: "setActionKind", ruleId: "rule-1", kind: "moveStop" },
      { type: "setActionKind", ruleId: "rule-1", kind: "moveTakeProfit" },
      { type: "setActionNumber", ruleId: "rule-1", field: "moveTakeProfit", text: "6" },
    );
    expect(actionOf(definition, "stretch")).toEqual({
      kind: "moveTakeProfit",
      to: { kind: "percent", value: 9 },
    });
    expect(actionOf(definition, "rule-1")).toEqual({
      kind: "moveTakeProfit",
      to: { kind: "percent", value: 6 },
    });
  });

  it("加仓次数只属于加仓：开仓上改它不动", () => {
    const state = ruleEditorStateOf(RICH_DEFINITION);
    expect(
      ruleEditorReducer(state, {
        type: "setActionNumber",
        ruleId: "dip",
        field: "maxAdds",
        text: "4",
      }),
    ).toBe(state);
  });

  it("动作种类不属于这一组时不动", () => {
    const state = ruleEditorStateOf(RICH_DEFINITION);
    expect(ruleEditorReducer(state, { type: "setActionKind", ruleId: "lock", kind: "open" })).toBe(
      state,
    );
    expect(
      ruleEditorReducer(state, { type: "setActionKind", ruleId: "dip", kind: "moveStop" }),
    ).toBe(state);
  });
});
