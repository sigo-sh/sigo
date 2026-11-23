import { describe, expect, it } from "vitest";

import {
  RICH_DEFINITION,
  TEMPLATE_DEFINITIONS,
  TREND_LIBRARY_ID,
} from "./__fixtures__/ruleDefinitions";
import { ruleEditorReducer, ruleEditorStateOf } from "./reducer";
import { ruleEditorView, strategyRulesOf } from "./view";

const view = ruleEditorView(ruleEditorStateOf(RICH_DEFINITION));
const [entryExit, exitManagement] = view.groups;
const rule = (id: string) =>
  [...entryExit.rules, ...exitManagement.rules].find((item) => item.id === id)!;

describe("规则视图：两组规则", () => {
  it("组、顺序、名字、启用", () => {
    expect(
      entryExit.rules.map(({ id, index, name, enabled }) => [id, index, name, enabled]),
    ).toEqual([
      ["quiet", 0, "Stay out late", true],
      ["breakout", 1, "Break above the channel", true],
      ["dip", 2, null, true],
      ["add-dip", 3, null, true],
      ["trim", 4, null, true],
      ["eth-alert", 5, null, true],
      ["exit-dip", 6, "RSI recovered", false],
    ]);
    expect(exitManagement.rules.map(({ id }) => id)).toEqual(["lock", "tighten"]);
    expect(view.issues).toEqual([]);
    expect(view.dirty).toBe(false);
  });

  it("条件树：not 折成 negated，路径原样回传 reducer；阈值是参数还是另一个观察点", () => {
    expect(rule("breakout").condition).toMatchObject({
      kind: "group",
      path: [],
      negated: false,
      join: "and",
      children: [
        {
          kind: "comparison",
          path: ["conditions", 0],
          negated: false,
          comparison: "crossAbove",
          left: {
            observationId: "close",
            barsAgo: "0",
            observation: { entryId: "price.close", label: "Close" },
          },
          right: {
            kind: "observation",
            operand: {
              observationId: "channel",
              observation: {
                source: "builtin",
                entryId: "indicator.highest",
                settings: { length: { source: "literal", text: "20" } },
                input: {
                  observationId: "high",
                  barsAgo: "1",
                  observation: { entryId: "price.high" },
                },
              },
            },
          },
        },
        {
          kind: "comparison",
          path: ["conditions", 1],
          negated: true,
          comparison: "gt",
          left: { observationId: "funding", observation: { entryId: "funding.rate", coin: null } },
          right: {
            kind: "value",
            value: {
              source: "parameter",
              parameterId: "funding-cap",
              title: "Funding cap",
              text: "0.0001",
              uses: 1,
            },
          },
        },
      ],
    });
    expect(rule("add-dip").condition).toMatchObject({
      left: { observationId: "rsi", barsAgo: "1" },
    });
    expect(rule("eth-alert").condition).toMatchObject({
      join: "or",
      children: [
        {
          kind: "truth",
          observation: {
            observation: {
              source: "custom",
              libraryId: TREND_LIBRARY_ID,
              revision: 2,
              name: "Above average",
              output: "boolean",
            },
          },
        },
        {
          comparison: "crossAbove",
          left: {
            observation: {
              entryId: "price.close",
              coin: "ETH",
              interval: "1h",
              label: "ETH 1h close",
            },
          },
        },
      ],
    });
  });
});

describe("规则视图：动作摘要", () => {
  it("突破挂单 + 限价、按风险定仓、参数止损、分批止盈（未分配的比例）、追踪止损", () => {
    expect(rule("breakout").action).toEqual({
      kind: "open",
      direction: "long",
      entryId: "breakout",
      entryType: "stopLimit",
      size: { kind: "risk", value: { source: "literal", text: "1" } },
      limitPrice: { source: "literal", text: "0.2" },
      triggerPrice: { source: "literal", text: "0.5" },
      exit: {
        id: "breakout-exit",
        stopLoss: {
          kind: "percent",
          reference: "entry",
          value: {
            source: "parameter",
            parameterId: "stop",
            title: "Stop loss %",
            text: "3",
            kind: "float",
            min: "0.1",
            max: "50",
            uses: 1,
          },
        },
        takeProfit: {
          mode: "steps",
          tiers: [
            {
              level: { kind: "percent", value: { source: "literal", text: "3" } },
              qtyPercent: "50",
            },
            {
              level: { kind: "price", value: { source: "literal", text: "150000" } },
              qtyPercent: "30",
            },
          ],
          unallocatedPercent: "20",
        },
        trailingStop: {
          distance: { kind: "percent", value: { source: "literal", text: "2" } },
          activation: { source: "literal", text: "4" },
        },
        reason: "Breakout exits",
      },
      notify: false,
      reason: "Close broke above the channel",
    });
  });

  it("市价 + signalClose 止损 + 单档止盈 + 附带通知；加仓 / 减仓 / 平仓 / 跳过 / 只通知 / 离场单管理", () => {
    expect(rule("dip").action).toMatchObject({
      kind: "open",
      entryType: "market",
      notify: true,
      exit: {
        stopLoss: { kind: "percent", reference: "signalClose" },
        takeProfit: { mode: "one", level: { kind: "price", value: { text: "120000" } } },
        trailingStop: null,
      },
    });
    expect(rule("add-dip").action).toEqual({
      kind: "add",
      entryId: "dip",
      size: { kind: "cash", value: { source: "literal", text: "500" } },
      maxAdds: { source: "literal", text: "2" },
      notify: false,
      reason: null,
    });
    expect(rule("trim").action).toMatchObject({
      kind: "reduce",
      percent: { text: "50" },
      reason: "Take some off",
    });
    expect(rule("exit-dip").action).toMatchObject({ kind: "close", entryId: "dip" });
    expect(rule("quiet").action).toEqual({ kind: "skip", notify: true });
    expect(rule("eth-alert").action).toEqual({ kind: "notify" });
    expect(rule("lock").action).toEqual({ kind: "moveStop", to: "breakeven", value: null });
    expect(rule("tighten").action).toEqual({
      kind: "moveStop",
      to: "profit",
      value: { source: "literal", text: "1" },
    });
  });

  it("分批止盈有档没填好时未分配比例为 null；新规则没有条件、没选动作", () => {
    const state = [
      { type: "addTier", ruleId: "breakout" },
      { type: "addRule", group: "entryExit" },
    ] as const;
    const edited = ruleEditorView(
      state.reduce(ruleEditorReducer, ruleEditorStateOf(RICH_DEFINITION)),
    );
    const breakout = edited.groups[0].rules.find(({ id }) => id === "breakout")!;
    expect(breakout.action).toMatchObject({ exit: { takeProfit: { unallocatedPercent: null } } });
    expect(edited.groups[0].rules.at(-1)).toMatchObject({
      id: "rule-1",
      condition: null,
      action: null,
    });
  });
});

describe("用到的观察点、参数、仓位", () => {
  it("观察点含间接用到的（指标的来源）；参数带被用次数；开仓的 entry ID", () => {
    expect(view.observations.map(({ id }) => id)).toEqual([
      "close",
      "high",
      "rsi",
      "channel",
      "eth",
      "funding",
      "gain",
      "hour",
      "trend",
    ]);
    expect(view.observations.find(({ id }) => id === "rsi")).toMatchObject({
      source: "builtin",
      entryId: "indicator.rsi",
      settings: { length: { source: "parameter", parameterId: "length", text: "14" } },
    });
    expect(view.parameters.map(({ id, uses }) => [id, uses])).toEqual([
      ["length", 1],
      ["oversold", 2],
      ["overbought", 1],
      ["stop", 1],
      ["gain", 3],
      ["funding-cap", 1],
      ["eth-level", 1],
      ["quiet-hour", 1],
    ]);
    expect(view.entryIds).toEqual(["breakout", "dip"]);
  });
});

describe("只读的 How it trades", () => {
  it("纯代码版本不可视化", () => {
    expect(strategyRulesOf({})).toEqual({ kind: "code" });
  });

  it.each(TEMPLATE_DEFINITIONS)("%s：结构化版本给规则视图，没有问题", (_name, definition) => {
    const rules = strategyRulesOf({ definition });
    expect(rules.kind).toBe("rules");
    if (rules.kind === "rules") expect(rules.view.issues).toEqual([]);
  });
});
