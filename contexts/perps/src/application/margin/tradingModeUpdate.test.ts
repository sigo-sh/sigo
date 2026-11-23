import { describe, expect, it } from "vitest";

import { planTradingModeUpdate } from "./tradingModeUpdate";

describe("planTradingModeUpdate", () => {
  it.each([
    ["cross", true],
    ["isolated", false],
  ] as const)("只改杠杆时保留权威 %s 模式", (marginMode, isCross) => {
    const plan = planTradingModeUpdate(
      { marginMode, leverage: 10 },
      { kind: "leverage", leverage: 7 },
    );

    expect(plan).toEqual({
      selection: { marginMode, leverage: 7 },
      request: { isCross, leverage: 7 },
    });
  });

  it("只改保证金模式时保留权威杠杆", () => {
    const plan = planTradingModeUpdate(
      { marginMode: "cross", leverage: 10 },
      { kind: "marginMode", marginMode: "isolated" },
    );

    expect(plan).toEqual({
      selection: { marginMode: "isolated", leverage: 10 },
      request: { isCross: false, leverage: 10 },
    });
  });

  it("权威 per-coin leverage 未就绪时拒绝规划写请求", () => {
    expect(() => planTradingModeUpdate(undefined, { kind: "leverage", leverage: 7 })).toThrow(
      "Authoritative trading mode not ready",
    );
  });
});
