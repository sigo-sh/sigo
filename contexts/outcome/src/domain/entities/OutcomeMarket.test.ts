import { describe, expect, it } from "vitest";

import { OUTCOME_MIN_NOTIONAL, OUTCOME_SZ_DECIMALS, OutcomeMarket } from "./OutcomeMarket";

// Akami=7003（USDH 盘）：Yes coin #70030 / No #70031；asset Yes=100070030 / No=100070031。
function akami(): OutcomeMarket {
  return new OutcomeMarket({
    outcomeId: 7003,
    name: "Akami",
    questionName: "What will Hypurr eat the most of?",
    quoteToken: "USDH",
    szDecimals: OUTCOME_SZ_DECIMALS,
    minNotional: OUTCOME_MIN_NOTIONAL,
  });
}

describe("OutcomeMarket — coin / token / asset id 编码", () => {
  const m = akami();

  it("coinFor：Yes=#{id*10} / No=#{id*10+1}", () => {
    expect(m.coinFor("yes")).toBe("#70030");
    expect(m.coinFor("no")).toBe("#70031");
    expect(m.yesCoin).toBe("#70030");
    expect(m.noCoin).toBe("#70031");
  });

  it("tokenIdFor：spotClearinghouseState token 主键 = id*10+side", () => {
    expect(m.tokenIdFor("yes")).toBe(70030);
    expect(m.tokenIdFor("no")).toBe(70031);
  });

  it("assetIdFor：下单 a 字段 = 1e8 + id*10 + side", () => {
    expect(m.assetIdFor("yes")).toBe(100070030);
    expect(m.assetIdFor("no")).toBe(100070031);
  });
});

describe("OutcomeMarket — 价精度（spot 变体 + clamp 0~1）", () => {
  const m = akami();

  it.each([
    ["0.5", 5],
    ["0.227", 5],
    ["0.05", 6],
  ])("priceScaleDecimals：参考价 %s → %i 位", (price, decimals) => {
    expect(m.priceScaleDecimals(price)).toBe(decimals);
  });

  it("priceScaleDecimals：参考价未加载时回落到 spot 小数位上限 8（szDecimals=0）", () => {
    expect(m.priceScaleDecimals()).toBe(8);
    expect(m.priceScaleDecimals(null)).toBe(8);
  });

  it("formatPrice：≤5 sig figs 原样保留", () => {
    expect(m.formatPrice("0.5411")).toBe("0.5411");
  });

  it("formatPrice：>5 sig figs 按 HL 规则 floor（mid 0.541125 → 0.54112）", () => {
    expect(m.formatPrice("0.541125")).toBe("0.54112");
  });

  it("formatPrice：>1 clamp 到 0.9999", () => {
    expect(m.formatPrice("1.08")).toBe("0.9999");
  });

  it("formatPrice：<=0 clamp 到下界 0.0001", () => {
    expect(m.formatPrice("0")).toBe("0.0001");
    expect(m.formatPrice("-5")).toBe("0.0001");
  });

  it("isValidPriceTick：严格落在 (0,1)", () => {
    expect(m.isValidPriceTick("0.5")).toBe(true);
    expect(m.isValidPriceTick("0")).toBe(false);
    expect(m.isValidPriceTick("1")).toBe(false);
    expect(m.isValidPriceTick("1.2")).toBe(false);
  });

  it("isValidPriceTick：超 5 sig figs 不合法", () => {
    // 0.500001 → 6 sig figs
    expect(m.isValidPriceTick("0.500001")).toBe(false);
  });
});

// ADR-0134 三门方向锁（决策 5：outcome 补齐量化门）。samples 落在 5 sig figs 的半位进位上，
// 且含 halfUp ≠ ceil 的行；三个 context 的门同名同向，outcome 额外先 clamp 到 (0,1)。
const priceDirectionSamples = [
  { input: "0.541125", floor: "0.54112", halfUp: "0.54113", ceil: "0.54113" },
  { input: "0.541124", floor: "0.54112", halfUp: "0.54112", ceil: "0.54113" },
] as const;

describe("OutcomeMarket — price 三门方向（ADR-0134）", () => {
  const m = akami();

  it.each(priceDirectionSamples)(
    "镜像权威值门恒 ROUND_HALF_UP：$input → $halfUp",
    ({ input, halfUp }) => {
      expect(m.formatOfficialPrice(input)).toBe(halfUp);
    },
  );

  it.each(priceDirectionSamples)("协议量化门 buy → floor：$input → $floor", ({ input, floor }) => {
    expect(m.roundToValidTick(input, "buy")).toBe(floor);
  });

  it.each(priceDirectionSamples)("协议量化门 sell → ceil：$input → $ceil", ({ input, ceil }) => {
    expect(m.roundToValidTick(input, "sell")).toBe(ceil);
  });

  it("两门都先 clamp 到 (0,1)——outcome 价是概率，越界值收敛到合法边界", () => {
    expect(m.formatOfficialPrice("1.08")).toBe("0.9999");
    expect(m.formatOfficialPriceFormatted("-5")).toBe("0.0001");
    expect(m.roundToValidTick("1.08", "sell")).toBe("0.9999");
    expect(m.roundToValidTick("0", "buy")).toBe("0.0001");
  });

  it("toWirePrice：合法 tick 序列化、非法价抛错（ADR-0134 决策 3）", () => {
    expect(m.toWirePrice("0.5411")).toBe("0.5411");
    expect(() => m.toWirePrice("0.541125")).toThrow(RangeError); // 超 5 sig figs
    expect(() => m.toWirePrice("0")).toThrow(RangeError); // 概率区间开区间
    expect(() => m.toWirePrice("1")).toThrow(RangeError);
    expect(() => m.toWirePrice("1.2")).toThrow(RangeError);
  });
});

describe("OutcomeMarket — stepPrice（限价 ±1¢ 步进）", () => {
  const m = akami();

  it("加减 0.01 后仍是合法 tick", () => {
    expect(m.stepPrice("0.54", 1, "buy")).toBe("0.55");
    expect(m.stepPrice("0.54", -1, "sell")).toBe("0.53");
    expect(m.isValidPriceTick(m.stepPrice("0.5412", 1, "buy"))).toBe(true);
  });

  it("浮点漂移回归：0.57 + 0.01 = 0.58（不是 0.5800000000000001）", () => {
    expect(m.stepPrice("0.57", 1, "buy")).toBe("0.58");
  });

  it("越界 clamp 在 (0,1) 内", () => {
    expect(m.stepPrice("0.995", 1, "buy")).toBe("0.9999");
    expect(m.stepPrice("0.005", -1, "sell")).toBe("0.0001");
  });

  it("空输入从 0 起步", () => {
    expect(m.stepPrice("", 1, "buy")).toBe("0.01");
  });
});

describe("OutcomeMarket — size / quote 格式化", () => {
  const m = akami();

  it("formatSize 截到 szDecimals(0)：只收整数 shares（SIGLA-1386）", () => {
    expect(m.formatSize("26.04")).toBe("26");
    expect(m.formatSize("2.5")).toBe("2");
  });
});

describe("OutcomeMarket — 盘口固定五位展示", () => {
  it.each([
    ["0.959", "0.95900"],
    ["0.79", "0.79000"],
    ["0.05", "0.05000"],
  ])("%s → %s，与参考概率量级无关", (price, expected) => {
    expect(akami().formatOfficialPriceFormattedForDisplay(price)).toBe(expected);
  });
});

describe("OutcomeMarket — 持仓 Entry/Mark Price 固定五位（SIGLA-1449）", () => {
  it.each([
    ["0.959", "0.95900"],
    ["0.4", "0.40000"],
  ])("%s → %s，与盘口展示列同值时结果一致", (price, expected) => {
    expect(akami().formatPositionPrice(price)).toBe(expected);
  });

  it("不走 spot 5 sig-figs 截位：与 formatOfficialPrice 系在小价位上分歧（证伪误用 sigfig 规则）", () => {
    const m = akami();

    expect(m.formatPositionPrice("0.0123456")).toBe("0.01235");
    // formatOfficialPrice 先按 5 sig figs HALF_UP，结果与固定 5 位小数不同。
    expect(m.formatOfficialPrice("0.0123456")).toBe("0.012346");
  });
});
