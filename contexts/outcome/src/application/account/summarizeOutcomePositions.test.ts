import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import type { OutcomePosition } from "./projectOutcomePositions";
import { summarizeOutcomePositions } from "./summarizeOutcomePositions";

/** 只构造摘要读取的字段；其余字段不参与计算，给稳定空值。 */
function position(value: string | null, pnl: string | null): OutcomePosition {
  return {
    positionValue: value === null ? null : new BigNumber(value),
    pnl: pnl === null ? null : new BigNumber(pnl),
  } as OutcomePosition;
}

describe("summarizeOutcomePositions", () => {
  it("空仓：计数 0、合计为 0（不是缺失）", () => {
    const summary = summarizeOutcomePositions([]);
    expect(summary.count).toBe(0);
    expect(summary.value?.toFixed()).toBe("0");
    expect(summary.pnl?.toFixed()).toBe("0");
  });

  it("多行合计走 BigNumber 逐行累加（有符号盈亏）", () => {
    const summary = summarizeOutcomePositions([position("40.5", "12.4"), position("45.7", "-3.2")]);
    expect(summary.count).toBe(2);
    expect(summary.value?.toFixed()).toBe("86.2");
    expect(summary.pnl?.toFixed()).toBe("9.2");
  });

  it("任一行缺 mark：对应合计为 null，不把未到数据当 0", () => {
    const summary = summarizeOutcomePositions([position("10", "1"), position(null, null)]);
    expect(summary.value).toBeNull();
    expect(summary.pnl).toBeNull();
  });

  it("估值与盈亏按各自的缺值轴独立判定", () => {
    const summary = summarizeOutcomePositions([position("10", null), position("5", "2")]);
    expect(summary.value?.toFixed()).toBe("15");
    expect(summary.pnl).toBeNull();
  });
});
