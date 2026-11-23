import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import type { PricePoint } from "../../entities/PricePoint";
import {
  complementPrice,
  observedProbability,
  priceHistoryDelta,
  priceToCents,
} from "./predictionOdds";

const point = (t: number, p: string): PricePoint => ({ t, probability: new BigNumber(p) });

describe("predictionOdds", () => {
  it("complementPrice：No = 1 − Yes", () => {
    expect(complementPrice("0.58").toString()).toBe("0.42");
    expect(complementPrice(new BigNumber("0.0135")).toString()).toBe("0.9865");
  });

  it("priceToCents：价 × 100（精度不丢，非 float）", () => {
    expect(priceToCents("0.5795").toString()).toBe("57.95");
    expect(priceToCents("0.235").toFixed(0)).toBe("24");
  });

  it("脏输入经 safeBN 兜底 0（不泄漏 NaN）", () => {
    expect(complementPrice("").toString()).toBe("1");
    expect(priceToCents("abc").toString()).toBe("0");
  });
});

describe("observedProbability — WS 观测 → 实时隐含概率", () => {
  it("bestBid+bestAsk 齐且价差窄（≤10¢）→ midpoint (bid+ask)/2", () => {
    const p = observedProbability({ bestBid: "0.50", bestAsk: "0.54", lastTradePrice: null });
    expect(p?.toString()).toBe("0.52");
  });

  it("盘口过宽（dead market 0.01/0.99）→ midpoint 不可信，退 lastTradePrice", () => {
    const p = observedProbability({ bestBid: "0.01", bestAsk: "0.99", lastTradePrice: "0.24" });
    expect(p?.toString()).toBe("0.24");
  });

  it("盘口过宽且无 lastTrade → null（壳回退 REST 快照，不显误导的 50%）", () => {
    expect(
      observedProbability({ bestBid: "0.01", bestAsk: "0.99", lastTradePrice: null }),
    ).toBeNull();
  });

  it("盘口一侧缺 → 退 lastTradePrice", () => {
    const p = observedProbability({ bestBid: "0.5", bestAsk: null, lastTradePrice: "0.6" });
    expect(p?.toString()).toBe("0.6");
  });

  it("仅 lastTradePrice → 用它", () => {
    const p = observedProbability({ bestBid: null, bestAsk: null, lastTradePrice: "0.63" });
    expect(p?.toString()).toBe("0.63");
  });

  it("三者皆缺（冷启动 / 空盘口无成交）→ null（壳回退快照）", () => {
    expect(observedProbability({ bestBid: null, bestAsk: null, lastTradePrice: null })).toBeNull();
  });
});

describe("priceHistoryDelta — 区间首末概率变动（pts）", () => {
  it("末 − 首（可正可负）", () => {
    expect(
      priceHistoryDelta([point(1, "0.40"), point(2, "0.50"), point(3, "0.58")])?.toString(),
    ).toBe("0.18");
    expect(priceHistoryDelta([point(1, "0.6"), point(2, "0.42")])?.toString()).toBe("-0.18");
  });

  it("不足 2 点 → null（无从算变动）", () => {
    expect(priceHistoryDelta([])).toBeNull();
    expect(priceHistoryDelta([point(1, "0.5")])).toBeNull();
  });
});
