/**
 * FundingEvent：szi 符号→Position Side、usdc 符号→收/付、rate→百分比、行身份 key、NaN 守卫。
 * 符号 worked example 取自 HL userFunding 文档示例（long + 正 rate → usdc 为负 = 用户支付）。
 */
import { describe, expect, it } from "vitest";

import type { UserFunding } from "./AccountDto";
import { fundingEventFromDto } from "./FundingEvent";

function dto(overrides: Partial<UserFunding> = {}): UserFunding {
  return {
    time: 1681222254710,
    coin: "ETH",
    usdc: "-3.625312",
    szi: "49.1477",
    fundingRate: "0.0000417",
    ...overrides,
  };
}

describe("FundingEvent", () => {
  it("HL 文档示例：szi 正 → Long，usdc 负 → 用户支付", () => {
    const e = fundingEventFromDto(dto());
    expect(e.positionSide).toBe("Long");
    expect(e.tradeSide).toBe("buy");
    expect(e.isReceived).toBe(false);
    expect(e.payment.toFixed(4)).toBe("-3.6253");
  });

  it("szi 负 → Short；usdc 正 → 用户收取", () => {
    const e = fundingEventFromDto(dto({ szi: "-0.5", usdc: "0.0123" }));
    expect(e.positionSide).toBe("Short");
    expect(e.tradeSide).toBe("sell");
    expect(e.isReceived).toBe(true);
  });

  it("absSize 去符号（方向由 positionSide 表达）", () => {
    const e = fundingEventFromDto(dto({ szi: "-0.5" }));
    expect(e.absSize.toFixed()).toBe("0.5");
  });

  it("ratePercent = fundingRate × 100（小数比率 → 百分比形态）", () => {
    const e = fundingEventFromDto(dto({ fundingRate: "0.0000417" }));
    expect(e.ratePercent.toFixed(4)).toBe("0.0042");
  });

  it("key = time-coin（无 oid 的行身份）", () => {
    const e = fundingEventFromDto(dto({ time: 100, coin: "SOL" }));
    expect(e.key).toBe("100-SOL");
  });

  it("非数字串 NaN 守卫到 0（不是 NaN 传播）", () => {
    const e = fundingEventFromDto(dto({ usdc: "abc", szi: "", fundingRate: "x" }));
    expect(e.payment.isZero()).toBe(true);
    expect(e.size.isZero()).toBe(true);
    expect(e.rate.isZero()).toBe(true);
  });
});
