import { describe, expect, it } from "vitest";

import { DEFAULT_TRADING_POLICY } from "@sigla/trade-execution/server";

import { decodeTradingPolicyView, TradingPolicyError } from "./tradingPolicyApi";

const VIEW = {
  policy: { ...DEFAULT_TRADING_POLICY, marketAllowlist: ["BTC"], maxLeverage: 5 },
  killSwitch: { engaged: true, changedAt: "2026-10-31T00:00:00.000Z", changedBy: "web" },
  updatedAt: null,
  defaults: DEFAULT_TRADING_POLICY,
  canLoosen: false,
  usage: { network: "testnet", day: "2026-10-31", dailyNotionalUsd: "12.5", dailyActions: 2 },
};

describe("decodeTradingPolicyView", () => {
  it("按线上形状逐字段解出视图", () => {
    expect(decodeTradingPolicyView(VIEW)).toEqual(VIEW);
    expect(decodeTradingPolicyView({ ...VIEW, usage: null }).usage).toBeNull();
  });

  it("坏形状（缺字段 / 档位不认识 / 白名单夹杂非字符串）一律 unknown，不猜", () => {
    for (const body of [
      { ...VIEW, canLoosen: "yes" },
      { ...VIEW, policy: { ...VIEW.policy, mode: "full_auto" } },
      { ...VIEW, policy: { ...VIEW.policy, marketAllowlist: ["BTC", 1] } },
      { ...VIEW, killSwitch: { engaged: true, changedAt: null, changedBy: "watch" } },
    ])
      expect(() => decodeTradingPolicyView(body)).toThrow(TradingPolicyError);
  });
});
