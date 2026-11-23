import { describe, expect, it } from "vitest";

import { EarnInterestRecord } from "../EarnInterest";
import { calculateLendingEarnedUsd, earnedByToken } from "./earnInterest";
import { reserveOf } from "./lendingFixtures.fixture";

const record = (token: string, supply: string, borrow = "0", time = 1) =>
  new EarnInterestRecord({ time, token, supply, borrow });

const tokens = [
  { index: 0, name: "USDC" },
  { index: 150, name: "HYPE" },
];

describe("earnedByToken", () => {
  it("只累 supply 腿，按 token 分组；borrow 不扣", () => {
    const totals = earnedByToken([
      record("USDC", "1.5", "9", 1),
      record("USDC", "0.5", "0", 2),
      record("HYPE", "2", "100", 3),
    ]);
    expect(totals.get("USDC")?.toFixed()).toBe("2");
    expect(totals.get("HYPE")?.toFixed()).toBe("2");
  });
});

describe("calculateLendingEarnedUsd", () => {
  it("多 token 按各自 oraclePx 折算", () => {
    const usd = calculateLendingEarnedUsd(
      [record("USDC", "2"), record("HYPE", "3", "0", 2)],
      tokens,
      [reserveOf(0, "0", "1"), reserveOf(150, "0.5", "20")],
    );
    expect(usd?.toFixed()).toBe("62");
  });

  it("非零 token 缺 reserve ⇒ undefined", () => {
    expect(
      calculateLendingEarnedUsd([record("HYPE", "3")], tokens, [reserveOf(0, "0", "1")]),
    ).toBeUndefined();
  });

  it("零数量 token 不因缺价失败", () => {
    const usd = calculateLendingEarnedUsd([record("HYPE", "0", "5")], tokens, []);
    expect(usd?.toFixed()).toBe("0");
  });

  it("无记录 = 0", () => {
    expect(calculateLendingEarnedUsd([], tokens, [])?.toFixed()).toBe("0");
  });
});
