import { describe, expect, it } from "vitest";

import { outcomeHeaderOpenInterest } from "../calculators/outcomeHeaderStats";
import { OutcomeTicker, type OutcomeAssetCtx } from "./OutcomeTicker";

export const ctx: OutcomeAssetCtx = {
  coin: "#115481",
  markPx: "0.3",
  midPx: "0.31",
  prevDayPx: "0.27",
  dayNtlVlm: "61.064",
  dayBaseVlm: "164",
  circulatingSupply: "462",
};

describe("OutcomeTicker 当前侧读投影", () => {
  it("Chance 取 mark，Price 取 mid，日变取 mark/prevDay，量不合并另一侧", () => {
    const ticker = new OutcomeTicker(ctx);
    expect(ticker.chancePercent?.toString()).toBe("30");
    expect(ticker.price?.toString()).toBe("0.31");
    expect(ticker.dailyChange?.diff.toString()).toBe("0.03");
    expect(ticker.dailyChange?.ratio.toFixed(8)).toBe("0.11111111");
    expect(ticker.quoteVolume?.toString()).toBe("61.064");
    expect(ticker.baseVolume?.toString()).toBe("164");
    expect(new OutcomeTicker({ ...ctx, midPx: null }).price?.toString()).toBe("0.3");
  });

  it.each(["0", "0.0", null, "NaN", "Infinity"])("prevDay %s 不伪造日变", (prevDayPx) => {
    expect(new OutcomeTicker({ ...ctx, prevDayPx }).dailyChange).toBeNull();
  });

  it.each([null, "", "abc", "NaN", "Infinity", "-Infinity"])("无效值 %s 保持缺失", (value) => {
    const ticker = new OutcomeTicker({
      ...ctx,
      markPx: value,
      midPx: value,
      dayNtlVlm: value,
      dayBaseVlm: value,
      circulatingSupply: value,
    });
    expect(ticker.chancePercent).toBeNull();
    expect(ticker.price).toBeNull();
    expect(ticker.dailyChange).toBeNull();
    expect(ticker.quoteVolume).toBeNull();
    expect(ticker.baseVolume).toBeNull();
    expect(ticker.circulatingSupply).toBeNull();
  });

  it("零价占位；Chance 非正占位，Price 保留官方 formatter 的负值/越界而不 clamp", () => {
    expect(new OutcomeTicker({ ...ctx, markPx: "0", midPx: "0" }).price).toBeNull();
    const negative = new OutcomeTicker({ ...ctx, markPx: "-0.1", midPx: null });
    expect(negative.chancePercent).toBeNull();
    expect(negative.price?.toString()).toBe("-0.1");
    const upper = new OutcomeTicker({ ...ctx, markPx: "1.1", midPx: null });
    expect(upper.price?.toString()).toBe("1.1");
    expect(upper.chancePercent?.toString()).toBe("110");
    expect(new OutcomeTicker({ ...ctx, midPx: "abc" }).price).toBeNull();
  });

  it("header OI 是两侧 CS 平均，缺侧不伪零，零量/零供应有效", () => {
    const first = new OutcomeTicker({ ...ctx, circulatingSupply: "400", markPx: "0.7" });
    const second = new OutcomeTicker({ ...ctx, circulatingSupply: "600", markPx: "0.3" });
    expect(outcomeHeaderOpenInterest(first, second)?.toString()).toBe("500");
    expect(outcomeHeaderOpenInterest(first, undefined)).toBeNull();
    expect(
      outcomeHeaderOpenInterest(first, new OutcomeTicker({ ...ctx, circulatingSupply: "-1" })),
    ).toBeNull();
    const zero = new OutcomeTicker({
      ...ctx,
      circulatingSupply: "0",
      dayNtlVlm: "0",
      dayBaseVlm: "0",
    });
    expect(outcomeHeaderOpenInterest(zero, zero)?.toString()).toBe("0");
    expect(zero.quoteVolume?.toString()).toBe("0");
    expect(
      outcomeHeaderOpenInterest(
        new OutcomeTicker({ ...ctx, circulatingSupply: "0.1" }),
        new OutcomeTicker({ ...ctx, circulatingSupply: "0.2" }),
      )?.toString(),
    ).toBe("0.15");
  });
});
