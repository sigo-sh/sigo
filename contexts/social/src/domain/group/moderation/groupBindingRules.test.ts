import { describe, expect, it } from "vitest";

import { groupBindingDenialOf, isRecurringSeriesGroupKey } from "./groupBindingRules";

describe("运营台绑定编辑判据（ADR-0280 §1–§3，SIGLA-2346）", () => {
  it("跨来源拒绝：asset 市场不能进 outcome 群，反之亦然", () => {
    expect(
      groupBindingDenialOf({
        action: "merge",
        fromGroupKey: "outcome:recurring:priceBinary:BTC:1d",
        targetGroupKey: "asset:BTC",
        target: "active",
      }),
    ).toBe("CROSS_ORIGIN");
    expect(
      groupBindingDenialOf({
        action: "move",
        fromGroupKey: "asset:hip3:para:TSLA",
        targetGroupKey: "outcome:question:4120",
        target: "active",
      }),
    ).toBe("CROSS_ORIGIN");
  });

  it("recurring 系列的单期不能单独挪，整个系列可以合并", () => {
    const key = "outcome:recurring:priceBinary:BTC:1d";
    expect(isRecurringSeriesGroupKey(key)).toBe(true);
    for (const action of ["move", "split"] as const)
      expect(
        groupBindingDenialOf({
          action,
          fromGroupKey: key,
          targetGroupKey: "outcome:recurring:priceBinary:BTC:4h",
          target: action === "split" ? "none" : "active",
        }),
      ).toBe("SERIES_LOCKED");
    expect(
      groupBindingDenialOf({
        action: "merge",
        fromGroupKey: key,
        targetGroupKey: "outcome:recurring:priceBinary:BTC:4h",
        target: "active",
      }),
    ).toBeNull();
  });

  it("拆分要新群键；改绑 / 合并的目标要活着（虚群也行）", () => {
    const base = { fromGroupKey: "asset:TSLA", targetGroupKey: "asset:hip3:cash:TSLA" };
    expect(groupBindingDenialOf({ ...base, action: "split", target: "none" })).toBeNull();
    expect(groupBindingDenialOf({ ...base, action: "split", target: "active" })).toBe("KEY_TAKEN");
    expect(groupBindingDenialOf({ ...base, action: "move", target: "virtual" })).toBeNull();
    expect(groupBindingDenialOf({ ...base, action: "move", target: "archived" })).toBe(
      "TARGET_ARCHIVED",
    );
    expect(groupBindingDenialOf({ ...base, action: "merge", target: "none" })).toBe(
      "TARGET_NOT_FOUND",
    );
    expect(
      groupBindingDenialOf({
        ...base,
        action: "move",
        targetGroupKey: "asset:TSLA",
        target: "active",
      }),
    ).toBe("SAME_GROUP_KEY");
    expect(
      groupBindingDenialOf({ ...base, action: "move", targetGroupKey: "BTC", target: "active" }),
    ).toBe("INVALID_GROUP_KEY");
  });
});
