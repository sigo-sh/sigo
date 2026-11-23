import { describe, expect, it } from "vitest";

import { routineAutoTradeBudgetOf } from "./routineAutoTradeBudget";

describe("routineAutoTradeBudgetOf", () => {
  it("已花 = 自动执行且没被 HL 拒的 notional 之和；余额 = 预算 − 已花", () => {
    expect(
      routineAutoTradeBudgetOf("100", [
        {
          submittedAt: "2026-10-31T01:00:00.000Z",
          actions: 1,
          notionalUsd: "30.50",
          rejected: false,
        },
        { submittedAt: "2026-10-31T02:00:00.000Z", actions: 1, notionalUsd: "20", rejected: false },
        // HL 拒了 / 确定没发出：不花预算
        { submittedAt: "2026-10-31T03:00:00.000Z", actions: 1, notionalUsd: "40", rejected: true },
      ]),
    ).toEqual({ budgetUsd: "100", spentUsd: "50.5", remainingUsd: "49.5", exhausted: false });
  });

  it("花超（报价到成交之间的价差）余额封底 0，算用完", () => {
    expect(
      routineAutoTradeBudgetOf("50", [
        {
          submittedAt: "2026-10-31T01:00:00.000Z",
          actions: 1,
          notionalUsd: "50.02",
          rejected: false,
        },
      ]),
    ).toEqual({ budgetUsd: "50", spentUsd: "50.02", remainingUsd: "0", exhausted: true });
  });

  it("余额不足 HL $10 最小单即算用完（再小也下不了一笔）", () => {
    expect(
      routineAutoTradeBudgetOf("100", [
        {
          submittedAt: "2026-10-31T01:00:00.000Z",
          actions: 1,
          notionalUsd: "90.01",
          rejected: false,
        },
      ]).exhausted,
    ).toBe(true);
    expect(routineAutoTradeBudgetOf("100", []).exhausted).toBe(false);
  });
});
