import { describe, expect, it } from "vitest";

import {
  acceptsTpslAmountInput,
  amountToTriggerPrice,
  triggerPriceToAmount,
  type TpslConvContext,
} from "./TpslCalculator";

// 黄金值取自设计稿 Hyperliquid Terminal mockup 实测（entry=100000, lev=10 便于心算）：
// long-tp «%»: (price/entry − 1) × lev × 100；long-sl 同式翻号取正亏损。
const longPct = (kind: "tp" | "sl"): TpslConvContext => ({
  kind,
  side: "buy",
  entry: "100000",
  leverage: 10,
  sizeAsset: "1",
  unit: "%",
});

describe("TpslCalculator — «%» 是 ROE（价格变动 × 杠杆）", () => {
  it("long TP：+10% 价 → gain = 100% ROE（10x）", () => {
    // (110000−100000)/100000 × 10 × 100 = 100
    expect(triggerPriceToAmount("110000", longPct("tp")).toFixed(2)).toBe("100.00");
  });

  it("long SL：−10% 价 → loss = 100%（正数表亏损）", () => {
    // signed = −(90000−100000)=+10000 → /100000×10×100 = 100
    expect(triggerPriceToAmount("90000", longPct("sl")).toFixed(2)).toBe("100.00");
  });

  it("逆向 long TP：gain 100% → 价 = 110000", () => {
    expect(amountToTriggerPrice("100", longPct("tp")).toFixed(2)).toBe("110000.00");
  });

  it("逆向 long SL：loss 100% → 价 = 90000", () => {
    expect(amountToTriggerPrice("100", longPct("sl")).toFixed(2)).toBe("90000.00");
  });

  it("round-trip：价 → gain → 价 不变", () => {
    const ctx = longPct("tp");
    const gain = triggerPriceToAmount("123456", ctx);
    expect(amountToTriggerPrice(gain, ctx).toFixed(2)).toBe("123456.00");
  });
});

describe("TpslCalculator — short 方向翻号", () => {
  const shortPct = (kind: "tp" | "sl"): TpslConvContext => ({
    kind,
    side: "sell",
    entry: "100000",
    leverage: 10,
    sizeAsset: "1",
    unit: "%",
  });

  it("short TP：价跌才是赚 → 90000 价 = +100% gain", () => {
    expect(triggerPriceToAmount("90000", shortPct("tp")).toFixed(2)).toBe("100.00");
  });

  it("short SL：价涨才是亏 → 110000 价 = +100% loss", () => {
    expect(triggerPriceToAmount("110000", shortPct("sl")).toFixed(2)).toBe("100.00");
  });

  it("逆向 short TP：gain 100% → 价 = 90000", () => {
    expect(amountToTriggerPrice("100", shortPct("tp")).toFixed(2)).toBe("90000.00");
  });
});

describe("TpslCalculator — «$» 绝对 PnL（按 base 数量）", () => {
  const usd = (kind: "tp" | "sl", sizeAsset: string): TpslConvContext => ({
    kind,
    side: "buy",
    entry: "100000",
    leverage: 10,
    sizeAsset,
    unit: "$",
  });

  it("long TP：0.5 BTC × (110000−100000) = +5000 USD", () => {
    expect(triggerPriceToAmount("110000", usd("tp", "0.5")).toFixed(2)).toBe("5000.00");
  });

  it("逆向：gain 5000 USD / 0.5 BTC → 价 = 110000", () => {
    expect(amountToTriggerPrice("5000", usd("tp", "0.5")).toFixed(2)).toBe("110000.00");
  });

  it("sizeAsset=0 时 «$» 正向算不出金额 → NaN（UI 留空 + 提示先填数量）", () => {
    expect(triggerPriceToAmount("110000", usd("tp", "0")).isNaN()).toBe(true);
  });

  it("sizeAsset=0 时 «$» 逆向退化为 entry（不臆造）", () => {
    expect(amountToTriggerPrice("5000", usd("tp", "0")).toFixed(2)).toBe("100000.00");
  });
});

describe("TpslCalculator — 无效入参留 NaN", () => {
  const base = longPct("tp");

  it("entry≤0 → NaN", () => {
    expect(triggerPriceToAmount("110000", { ...base, entry: "0" }).isNaN()).toBe(true);
    expect(amountToTriggerPrice("100", { ...base, entry: "0" }).isNaN()).toBe(true);
  });

  it("空串价 → NaN", () => {
    expect(triggerPriceToAmount("", base).isNaN()).toBe(true);
    expect(amountToTriggerPrice("", base).isNaN()).toBe(true);
  });

  it("«%» 下 leverage≤0 → NaN", () => {
    expect(triggerPriceToAmount("110000", { ...base, leverage: 0 }).isNaN()).toBe(true);
  });
});

describe("acceptsTpslAmountInput（SIGLA-1146）", () => {
  it.each(["", "-", "-.", "-5", "-5.12", "5.", "12.34", "-0."])("% 接纳 %j", (v) => {
    expect(acceptsTpslAmountInput(v, "%")).toBe(true);
  });
  it.each(["5-", "--5", "12.345", "-12.345", "1-2", "a"])("% 拒收 %j", (v) => {
    expect(acceptsTpslAmountInput(v, "%")).toBe(false);
  });
  it.each(["", "-", "12", "-12"])("$ 接纳 %j", (v) => {
    expect(acceptsTpslAmountInput(v, "$")).toBe(true);
  });
  it.each(["12.", "1.5", "-.", "5-", "--5"])("$ 拒收 %j", (v) => {
    expect(acceptsTpslAmountInput(v, "$")).toBe(false);
  });
});
