import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { assessOutcomeConvertDraft } from "./outcomeConvertDraft";

const assess = (amount: string, available: string, szDecimals = 0) =>
  assessOutcomeConvertDraft({ amount, available: new BigNumber(available), szDecimals });

describe("assessOutcomeConvertDraft", () => {
  it("合法输入给出规整后的 wire 串", () => {
    const draft = assess("5", "10");
    expect(draft.ok && draft.amount).toBe("5");
  });

  it("等于可用量放行（MAX 回填）", () => {
    expect(assess("10", "10").ok).toBe(true);
  });

  it("可用量为 0 → noAvailable，且先于输入判定", () => {
    expect(assess("", "0")).toEqual({ ok: false, issue: "noAvailable" });
    expect(assess("5", "0")).toEqual({ ok: false, issue: "noAvailable" });
  });

  it("空输入 → empty", () => {
    expect(assess("", "10")).toEqual({ ok: false, issue: "empty" });
    expect(assess("  ", "10")).toEqual({ ok: false, issue: "empty" });
  });

  it("非数 / 零 / 负数 → invalid（挡 BigNumber NaN）", () => {
    for (const bad of ["abc", ".", "0", "-3"]) {
      expect(assess(bad, "10")).toEqual({ ok: false, issue: "invalid" });
    }
  });

  it("规整到 lot 后为 0 → belowLot", () => {
    expect(assess("0.4", "10")).toEqual({ ok: false, issue: "belowLot" });
  });

  it("按 lot 向下规整后再比较可用量", () => {
    const draft = assess("2.567", "10", 2);
    expect(draft.ok && draft.amount).toBe("2.56");
  });

  it("超过可用量 → exceedsAvailable", () => {
    expect(assess("11", "10")).toEqual({ ok: false, issue: "exceedsAvailable" });
  });
});
