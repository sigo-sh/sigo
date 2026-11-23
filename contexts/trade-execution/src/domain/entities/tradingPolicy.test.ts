import { describe, expect, it } from "vitest";

import { DEFAULT_TRADING_POLICY, loosenedDimensions, type TradingPolicy } from "./tradingPolicy";
import { parseTradingPolicy } from "./tradingPolicySchema";

const POLICY: TradingPolicy = {
  ...DEFAULT_TRADING_POLICY,
  marketAllowlist: ["BTC", "ETH"],
  maxLeverage: 5,
};

describe("loosenedDimensions", () => {
  it("原样提交不算调松", () => {
    expect(loosenedDimensions(POLICY, POLICY)).toEqual([]);
  });

  it("切到闸内自动、调高额度 / 价格保护 / 杠杆 = 调松，逐维列出", () => {
    expect(
      loosenedDimensions(POLICY, {
        ...POLICY,
        mode: "auto",
        maxOrderNotionalUsd: "100.01",
        maxDailyLossUsd: "1000",
        perMinuteActionLimit: POLICY.perMinuteActionLimit + 1,
        maxAdverseDeviationPct: "6",
        maxLeverage: 6,
      }),
    ).toEqual([
      "mode",
      "maxOrderNotionalUsd",
      "maxDailyLossUsd",
      "perMinuteActionLimit",
      "maxAdverseDeviationPct",
      "maxLeverage",
    ]);
  });

  it("调低 / 切回每笔确认 = 收紧，不算调松", () => {
    const loose: TradingPolicy = { ...POLICY, mode: "auto", maxLeverage: null };
    expect(
      loosenedDimensions(loose, {
        ...loose,
        mode: "per_trade",
        maxDailyNotionalUsd: "999",
        dailyActionBudget: 1,
        maxLeverage: 3,
      }),
    ).toEqual([]);
  });

  it("白名单：去掉限制或加市场 = 调松；删市场 = 收紧；大小写不敏感", () => {
    expect(loosenedDimensions(POLICY, { ...POLICY, marketAllowlist: null })).toEqual([
      "marketAllowlist",
    ]);
    expect(loosenedDimensions(POLICY, { ...POLICY, marketAllowlist: ["btc", "SOL"] })).toEqual([
      "marketAllowlist",
    ]);
    expect(loosenedDimensions(POLICY, { ...POLICY, marketAllowlist: ["eth"] })).toEqual([]);
    expect(
      loosenedDimensions(
        { ...POLICY, marketAllowlist: null },
        { ...POLICY, marketAllowlist: ["BTC"] },
      ),
    ).toEqual([]);
  });

  it("杠杆上限：从有到无 = 调松", () => {
    expect(loosenedDimensions(POLICY, { ...POLICY, maxLeverage: null })).toEqual(["maxLeverage"]);
  });
});

describe("parseTradingPolicy", () => {
  it("规范化：金额去尾零、白名单大写去重", () => {
    expect(
      parseTradingPolicy({
        ...DEFAULT_TRADING_POLICY,
        maxOrderNotionalUsd: "250.50",
        marketAllowlist: ["btc", " BTC ", "hype/usdc"],
      }),
    ).toEqual({
      ok: true,
      policy: {
        ...DEFAULT_TRADING_POLICY,
        maxOrderNotionalUsd: "250.5",
        marketAllowlist: ["BTC", "HYPE/USDC"],
      },
    });
  });

  it("日亏上限不可删（null / 0 / 负数都拒）", () => {
    for (const maxDailyLossUsd of [null, "0", "-5", "abc"])
      expect(parseTradingPolicy({ ...DEFAULT_TRADING_POLICY, maxDailyLossUsd }).ok).toBe(false);
  });

  it("越过平台上限拒：每分钟 > 10、每日 > 1000、单笔 < HL $10 下限、价格保护 > 20%", () => {
    for (const patch of [
      { perMinuteActionLimit: 11 },
      { dailyActionBudget: 1001 },
      { dailyActionBudget: 1.5 },
      { maxOrderNotionalUsd: "9.99" },
      { maxAdverseDeviationPct: "20.01" },
      { maxLeverage: 0 },
      { marketAllowlist: [] },
    ])
      expect(parseTradingPolicy({ ...DEFAULT_TRADING_POLICY, ...patch }).ok).toBe(false);
  });
});
