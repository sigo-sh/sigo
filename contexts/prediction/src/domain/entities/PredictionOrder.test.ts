import { describe, expect, it } from "vitest";

import { PredictionOrder, type PredictionOrderFields } from "./PredictionOrder";

const order = (overrides: Partial<PredictionOrderFields> = {}): PredictionOrder =>
  new PredictionOrder({
    id: "0xoid",
    asset: "tok-1",
    conditionId: "0xcond",
    side: "BUY",
    outcome: "Yes",
    price: "0.42",
    originalSize: "1000",
    sizeMatched: "0",
    expirationMs: null,
    status: "live",
    title: null,
    subtitle: null,
    icon: null,
    ...overrides,
  });

describe("PredictionOrder", () => {
  it("边界归一化：线上字符串金额 → BigNumber", () => {
    const o = order({ price: "0.42", originalSize: "1000", sizeMatched: "320" });
    expect(o.price.toString()).toBe("0.42");
    expect(o.originalSize.toString()).toBe("1000");
    expect(o.sizeMatched.toString()).toBe("320");
  });

  it("total = 限价 × 原始量（十进制精确，不走 float）", () => {
    expect(order({ price: "0.42", originalSize: "1000" }).total.toString()).toBe("420");
    expect(order({ price: "0.58", originalSize: "1500" }).total.toString()).toBe("870");
  });

  it("filledFraction / isPartiallyFilled：部分成交", () => {
    const o = order({ originalSize: "800", sizeMatched: "320" });
    expect(o.filledFraction.toString()).toBe("0.4");
    expect(o.isPartiallyFilled).toBe(true);
  });

  it("全未成交：filledFraction=0，isPartiallyFilled=false", () => {
    const o = order({ originalSize: "1000", sizeMatched: "0" });
    expect(o.filledFraction.toString()).toBe("0");
    expect(o.isPartiallyFilled).toBe(false);
  });

  it("expirationMs=null → until-cancelled（GTC/本仓恒此）", () => {
    expect(order({ expirationMs: null }).isUntilCancelled).toBe(true);
  });

  it("expirationMs 有值 → 非 until-cancelled（GTD 到期时刻如实透出）", () => {
    const o = order({ expirationMs: 1_780_000_000_000 });
    expect(o.isUntilCancelled).toBe(false);
    expect(o.expirationMs).toBe(1_780_000_000_000);
  });

  it("SELL 侧也认（别处挂的单可能是卖）", () => {
    expect(order({ side: "SELL" }).side).toBe("SELL");
  });

  it("outcome 原样保留（任意字符串，不解释）", () => {
    expect(order({ outcome: "Over 2.5" }).outcome).toBe("Over 2.5");
  });
});
