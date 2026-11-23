import { setupI18n } from "@lingui/core";
import { describe, expect, it } from "vitest";

import type { StructuredStrategyDefinition } from "@sigla/strategy";
import { ruleEditorReducer, ruleEditorStateOf, ruleEditorView } from "@sigla/strategy/shell";

import {
  addedConditionPath,
  conditionAt,
  findRule,
  liveSelection,
  PARAMS_SELECTION,
} from "./editorSelection";
import { observationName } from "./observationCopy";
import { actionParts, conditionLines, type SentencePart } from "./ruleSentence";

// 规则视图的白话句子与编辑页选中项（SIG-210）：投影来自 context（`ruleEditorView`），这里只验壳的翻译与选中项校正。

const i18n = setupI18n({ locale: "en", messages: { en: {} } });

/** 官方 RSI 抄底模板的结构化定义，另加一条带子组的规则。 */
const DEFINITION = {
  schemaVersion: 1,
  parameters: [
    { id: "length", title: "RSI length", kind: "int", defval: 14, minval: 2, maxval: 100 },
    { id: "oversold", title: "Oversold level", kind: "float", defval: 30, minval: 1, maxval: 50 },
    { id: "exit", title: "Exit level", kind: "float", defval: 50, minval: 10, maxval: 90 },
  ],
  observations: [
    { id: "close", kind: "price", field: "close" },
    {
      id: "rsi",
      kind: "indicator",
      indicator: "rsi",
      source: { kind: "observation", id: "close" },
      length: { kind: "parameter", id: "length" },
    },
  ],
  rules: {
    entryExit: [
      {
        id: "buy-dip",
        name: "Buy the dip",
        condition: {
          kind: "cross",
          direction: "below",
          left: { kind: "observation", id: "rsi" },
          right: { kind: "parameter", id: "oversold" },
        },
        action: {
          kind: "open",
          direction: "long",
          entryId: "long",
          size: { kind: "percent_of_equity", value: 50 },
          exit: { id: "long-exit", stopLoss: { kind: "percent", value: 2.5 } },
        },
      },
      {
        id: "exit-recovery",
        condition: {
          kind: "and",
          conditions: [
            {
              kind: "compare",
              op: "gt",
              left: { kind: "observation", id: "rsi" },
              right: { kind: "parameter", id: "exit" },
            },
            {
              kind: "or",
              conditions: [
                {
                  kind: "compare",
                  op: "gt",
                  left: { kind: "observation", id: "close" },
                  right: { kind: "parameter", id: "exit" },
                },
              ],
            },
          ],
        },
        action: { kind: "close", entryId: "long" },
      },
    ],
  },
} as unknown as StructuredStrategyDefinition;

const text = (parts: readonly SentencePart[]) => parts.map((part) => part.text).join(" ");

function viewOf(definition: StructuredStrategyDefinition = DEFINITION) {
  return ruleEditorView(ruleEditorStateOf(definition));
}

describe("规则句子", () => {
  it("内置观察点没起名时按目录项 + 设置命名，读收盘价不写来源", () => {
    const rsi = viewOf().observations.find(({ id }) => id === "rsi")!;
    expect(observationName(i18n, rsi)).toBe("RSI (14)");
  });

  it("单个条件一行 If；开仓动作带仓位与止损", () => {
    const rule = findRule(viewOf(), "buy-dip")!;
    const lines = conditionLines(i18n, rule.condition);
    expect(lines).toHaveLength(1);
    expect(lines[0]!.lead).toBe("If");
    expect(text(lines[0]!.parts)).toBe("RSI (14) crosses below 30");
    expect(text(actionParts(i18n, rule.action, ["long"]))).toBe(
      "Open long · 50% of equity · Stop loss 2.5%",
    );
  });

  it("根组逐条列出，子组先给一行 any of 再缩进", () => {
    const rule = findRule(viewOf(), "exit-recovery")!;
    const lines = conditionLines(i18n, rule.condition);
    expect(lines.map(({ lead, depth }) => [lead, depth])).toEqual([
      ["If", 0],
      ["and", 0],
      [null, 1],
    ]);
    expect(text(lines[1]!.parts)).toBe("any of");
    expect(text(lines[2]!.parts)).toBe("Close is above 50");
  });

  it("只有一笔仓位时平仓不写 entry ID", () => {
    const rule = findRule(viewOf(), "exit-recovery")!;
    expect(text(actionParts(i18n, rule.action, ["long"]))).toBe("Close position");
    expect(text(actionParts(i18n, rule.action, ["long", "short"]))).toBe("Close position long");
  });
});

describe("编辑页选中项", () => {
  it("新加条件：加进根组排最后，加到单个条件上和它包成一组排第二", () => {
    const view = viewOf();
    expect(addedConditionPath(findRule(view, "exit-recovery")!)).toEqual(["conditions", 2]);
    expect(addedConditionPath(findRule(view, "buy-dip")!)).toEqual(["conditions", 1]);
    expect(addedConditionPath(findRule(view, "exit-recovery")!, ["conditions", 1])).toEqual([
      "conditions",
      1,
      "conditions",
      1,
    ]);
  });

  it("算出的路径与 context 加完后的真实路径一致", () => {
    const state = ruleEditorStateOf(DEFINITION);
    const before = findRule(ruleEditorView(state), "buy-dip")!;
    const expected = addedConditionPath(before)!;
    const next = ruleEditorReducer(state, {
      type: "addCondition",
      ruleId: "buy-dip",
      condition: { left: { kind: "builtin", entryId: "price.close" }, comparison: "gt" },
    });
    const node = conditionAt(findRule(ruleEditorView(next), "buy-dip")!.condition, expected);
    expect(node?.kind).toBe("comparison");
  });

  it("选中的条件被删掉后回到参数总表", () => {
    const state = ruleEditorStateOf(DEFINITION);
    const selection = {
      kind: "condition",
      ruleId: "exit-recovery",
      path: ["conditions", 0],
    } as const;
    expect(liveSelection(ruleEditorView(state), selection)).toBe(selection);
    const removed = ruleEditorReducer(state, { type: "removeRule", ruleId: "exit-recovery" });
    expect(liveSelection(ruleEditorView(removed), selection)).toBe(PARAMS_SELECTION);
  });
});
