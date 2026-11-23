import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { DEFAULT_MAX_SLIPPAGE_BPS } from "@sigla/trading-kernel";

import { SpotMarket } from "../../domain/entities/SpotMarket";
import {
  assessSpotOrderDraft,
  resolveSpotMarketPrice,
  resolveSpotOrderSizeRatio,
  spotOrderDraftPatchForBookLevel,
  spotOrderDraftPatchForSizeRatio,
  type AssessSpotOrderContext,
  type SpotOrderDraft,
} from "./SpotOrderAssessment";
import { INITIAL_SPOT_ORDER_DRAFT } from "./spotOrderTicketReducer";

function hypeMarket(): SpotMarket {
  return new SpotMarket({
    name: "HYPE",
    tokenIdx: 1,
    assetIndex: 1035,
    wsCoin: "@1035",
    szDecimals: 2,
    quote: "USDC",
    quoteTokenIdx: 0,
    tokenId: "0x7317beb7cceed72ef0b346074cc8e7ab",
    isCanonical: false,
    isStrict: false,
  });
}

// PURR：szDecimals=0（整数手），用于覆盖「按金额输入 floor 到整数手后跌破 $10」
function purrMarket(): SpotMarket {
  return new SpotMarket({
    name: "PURR",
    tokenIdx: 0,
    assetIndex: 10000,
    wsCoin: "@0",
    szDecimals: 0,
    quote: "USDC",
    quoteTokenIdx: 0,
    tokenId: "0xc4bf3f870c0e9465323c0b6ed28096c2",
    isCanonical: true,
    isStrict: false,
  });
}

type AssessableSpotOrderDraft = SpotOrderDraft & {
  readonly orderType: Exclude<SpotOrderDraft["orderType"], "chase">;
};

function draft(overrides: Partial<AssessableSpotOrderDraft> = {}): AssessableSpotOrderDraft {
  return {
    side: "buy",
    orderType: "limit",
    orderBasis: "size",
    sizeInput: "10",
    valueInput: "",
    price: "20",
    tif: "Gtc",
    scaleTif: "Gtc",
    scaleStartPrice: "",
    scaleEndPrice: "",
    scaleTotalOrders: "",
    scaleSizeSkew: "1",
    twapRunningDays: "",
    twapRunningHours: "",
    twapRunningMinutes: "30",
    twapRandomize: false,
    twapAdvancedEnabled: false,
    twapTriggerPrice: "",
    twapMaxPrice: "",
    twapMinPrice: "",
    ...overrides,
  };
}

function ctx(overrides: Partial<AssessSpotOrderContext> = {}): AssessSpotOrderContext {
  return {
    market: hypeMarket(),
    availableBase: new BigNumber("100"),
    availableQuote: new BigNumber("1000"),
    maxSlippageBps: DEFAULT_MAX_SLIPPAGE_BPS,
    ...overrides,
  };
}

describe("assessSpotOrderDraft — 合法草稿", () => {
  it("合法 limit buy → canSubmit，vars 为 limit intent", () => {
    const a = assessSpotOrderDraft(draft(), ctx());
    expect(a.canSubmit).toBe(true);
    expect(a.orderValue?.toFixed(2)).toBe("200.00");
    expect(a.blockers).toEqual([]);
    expect(a.vars).toEqual({
      kind: "limit",
      market: expect.any(SpotMarket),
      side: "buy",
      size: "10",
      price: "20",
      tif: "Gtc",
    });
  });

  it("合法 limit sell → canSubmit", () => {
    const a = assessSpotOrderDraft(draft({ side: "sell" }), ctx());
    expect(a.canSubmit).toBe(true);
    expect(a.vars).toMatchObject({ kind: "limit", side: "sell" });
  });

  it.each(["Gtc", "Ioc", "Alo"] as const)("普通 Limit 将 %s 原样映射到 intent", (tif) => {
    const assessment = assessSpotOrderDraft(draft({ tif, scaleTif: "Ioc" }), ctx());
    expect(assessment.vars).toMatchObject({ kind: "limit", tif });
  });

  it("market buy + mid → market intent，滑点取设置值（默认 8% = 800bps）", () => {
    const a = assessSpotOrderDraft(draft({ orderType: "market", price: "" }), ctx({ mid: "20" }));
    expect(a.canSubmit).toBe(true);
    expect(a.vars).toMatchObject({ kind: "market", mid: "20", slippageBps: 800 });
  });

  // SIGLA-67：现货市价单与永续下单区共用同一个用户滑点设置。
  it("用户改滑点 → 市价 intent 跟随", () => {
    const a = assessSpotOrderDraft(
      draft({ orderType: "market", price: "" }),
      ctx({ mid: "20", maxSlippageBps: 50 }),
    );
    expect(a.vars).toMatchObject({ kind: "market", slippageBps: 50 });
  });
});

describe("resolveSpotMarketPrice", () => {
  it("100% 用户偏好：buy 使用完整滑点，sell 与 perps 同样夹到 70%", () => {
    expect(resolveSpotMarketPrice(hypeMarket(), "20", "buy", 10_000)).toBe("40");
    expect(resolveSpotMarketPrice(hypeMarket(), "20", "sell", 10_000)).toBe("6");
  });
});

// 刻意偏离官方，见 ADR-0103 决策 3：官方 spot 回填全量累计、由 `Insufficient Balance` 按钮态拦；
// Sigla 夹到 sell 可卖 base / buy 可用 quote ÷ 被点档位价，SIGLA-1112 裁决维持。
// quote 单位口径见 ADR-0103 决策 4：逐字镜像官方 min(累计 quote, cap × 被点档位价)，SIGLA-1352 补上
// spot intent 的 totalQuote 字段后与 perps/RO 同构。
describe("spotOrderDraftPatchForBookLevel（刻意偏离官方，见 ADR-0103 决策 3/4）", () => {
  it("买侧用 quote 预算截 Max，点击 bid 不翻 side", () => {
    const original = draft({ side: "buy", orderType: "market", orderBasis: "size" });
    const patch = spotOrderDraftPatchForBookLevel(
      original,
      {
        market: hypeMarket(),
        availableBase: new BigNumber("9"),
        availableQuote: new BigNumber("100"),
      },
      {
        level: { px: "20", total: "8", totalQuote: "160" },
        side: "bid",
        column: "size",
        unit: "base",
      },
    );
    expect(patch).toMatchObject({ orderType: "limit", orderBasis: "size", sizeInput: "5" });
    expect(original.side).toBe("buy");
  });

  it("卖侧用可卖量截断，quote 单位夹到 availableBase × 被点档位价", () => {
    const patch = spotOrderDraftPatchForBookLevel(
      draft({ side: "sell" }),
      {
        market: hypeMarket(),
        availableBase: new BigNumber("3"),
        availableQuote: new BigNumber("1000"),
      },
      {
        level: { px: "20", total: "8", totalQuote: "160" },
        side: "ask",
        column: "total",
        unit: "quote",
      },
    );
    expect(patch).toMatchObject({ orderBasis: "value", valueInput: "60" });
  });

  it("买侧 quote 预算 ÷ 被点档位价后 floor 到 szDecimals", () => {
    const patch = spotOrderDraftPatchForBookLevel(
      draft({ side: "buy" }),
      {
        market: hypeMarket(),
        availableBase: new BigNumber("0"),
        availableQuote: new BigNumber("100"),
      },
      {
        level: { px: "30", total: "8", totalQuote: "240" },
        side: "ask",
        column: "size",
        unit: "base",
      },
    );
    expect(patch).toMatchObject({ orderBasis: "size", sizeInput: "3.33" });
  });

  it("买侧 quote 单位余额受限 ⇒ 夹到 availableQuote（忽略更大的 totalQuote）", () => {
    const patch = spotOrderDraftPatchForBookLevel(
      draft({ side: "buy" }),
      {
        market: hypeMarket(),
        availableBase: new BigNumber("0"),
        availableQuote: new BigNumber("100"),
      },
      {
        level: { px: "20", total: "8", totalQuote: "100000" },
        side: "ask",
        column: "size",
        unit: "quote",
      },
    );
    expect(patch).toMatchObject({ orderBasis: "value", valueInput: "100" });
  });

  it("买侧 quote 单位余额充足 ⇒ valueInput 取 level.totalQuote（不退化为累计 base × 被点档位价）", () => {
    const patch = spotOrderDraftPatchForBookLevel(
      draft({ side: "buy" }),
      {
        market: hypeMarket(),
        availableBase: new BigNumber("0"),
        availableQuote: new BigNumber("100000"),
      },
      // total × px = 160，totalQuote 故意取不同值 150，断言必须读 totalQuote 字段本身。
      {
        level: { px: "20", total: "8", totalQuote: "150" },
        side: "ask",
        column: "size",
        unit: "quote",
      },
    );
    expect(patch).toMatchObject({ orderBasis: "value", valueInput: "150" });
  });

  it("quote 单位 cap 为 0 ⇒ valueInput 回填空串", () => {
    const patch = spotOrderDraftPatchForBookLevel(
      draft({ side: "buy" }),
      {
        market: hypeMarket(),
        availableBase: new BigNumber("0"),
        availableQuote: new BigNumber("0"),
      },
      {
        level: { px: "20", total: "8", totalQuote: "160" },
        side: "ask",
        column: "size",
        unit: "quote",
      },
    );
    expect(patch).toMatchObject({ orderBasis: "value", valueInput: "" });
  });

  it.each([
    ["buy", "1000", "0"],
    ["sell", "0", "100"],
  ] as const)("%s 侧余额充足时取累计量（min 而非恒填可用量）", (side, quote, base) => {
    const patch = spotOrderDraftPatchForBookLevel(
      draft({ side }),
      {
        market: hypeMarket(),
        availableBase: new BigNumber(base),
        availableQuote: new BigNumber(quote),
      },
      {
        level: { px: "20", total: "8", totalQuote: "160" },
        side: "ask",
        column: "total",
        unit: "base",
      },
    );
    expect(patch).toMatchObject({ orderBasis: "size", sizeInput: "8" });
  });

  // SIGLA-1352：余额不足一手（cappedSize floor 到 szDecimals 后为 0）必须回填空串，不得抛
  // RangeError；镜像 perps `formatPositiveOrderSize`。
  describe("余额不足一手 — floor 为 0 不抛错（SIGLA-1352）", () => {
    it("buy · availableQuote 3 · 点 px 4.7 档 Size 列（base）⇒ 不抛，sizeInput 空串", () => {
      const patch = spotOrderDraftPatchForBookLevel(
        draft({ side: "buy" }),
        {
          market: purrMarket(),
          availableBase: new BigNumber("0"),
          availableQuote: new BigNumber("3"),
        },
        {
          level: { px: "4.7", total: "100", totalQuote: "470" },
          side: "ask",
          column: "size",
          unit: "base",
        },
      );
      expect(patch).toEqual({
        price: "4.7",
        orderType: "limit",
        orderBasis: "size",
        sizeInput: "",
      });
    });

    it("sell · availableBase 0.5 · 点 Total 列（base）⇒ 不抛，sizeInput 空串", () => {
      const patch = spotOrderDraftPatchForBookLevel(
        draft({ side: "sell" }),
        {
          market: purrMarket(),
          availableBase: new BigNumber("0.5"),
          availableQuote: new BigNumber("1000"),
        },
        {
          level: { px: "5", total: "10", totalQuote: "50" },
          side: "bid",
          column: "total",
          unit: "base",
        },
      );
      expect(patch).toEqual({ price: "5", orderType: "limit", orderBasis: "size", sizeInput: "" });
    });
  });
});

describe("spot 数量百分比派生", () => {
  it("买入按 quote 预算，拖动后 size 与派生百分比同源", () => {
    const context = ctx({ mid: "20", markPx: "20", availableQuote: new BigNumber("100") });
    const original = draft({
      side: "buy",
      orderType: "market",
      orderBasis: "size",
      sizeInput: "",
      price: "",
    });
    const next = { ...original, ...spotOrderDraftPatchForSizeRatio(original, context, 40) };
    expect(next.sizeInput).toBe("2");
    expect(resolveSpotOrderSizeRatio(next, context)).toBe(40);
  });

  // SIGLA-1139：官方 Buy Market / TWAP 的 % 反填按 markPx（实测），不是 mid；缺 markPx 不回退 mid。
  it.each(["market", "twap"] as const)("买入 %s 的 % 反填分母 = markPx", (orderType) => {
    const context = ctx({
      mid: "66.035",
      markPx: "66.557",
      availableQuote: new BigNumber("232.61"),
    });
    const original = draft({ side: "buy", orderType, orderBasis: "size", sizeInput: "" });
    const next = { ...original, ...spotOrderDraftPatchForSizeRatio(original, context, 100) };
    expect(next.sizeInput).toBe(
      new BigNumber("232.61")
        .div("66.557")
        .decimalPlaces(context.market.szDecimals, BigNumber.ROUND_DOWN)
        .toFixed(),
    );
    const { markPx: _omit, ...noMark } = context;
    expect(spotOrderDraftPatchForSizeRatio(original, noMark, 100)).toEqual({ sizeInput: "" });
  });

  it("limit 买入按 USDC 金额、未填价：滑块写回金额后派生百分比同步，不回弹 0", () => {
    const context = ctx({ availableQuote: new BigNumber("1000") });
    const original = draft({
      side: "buy",
      orderType: "limit",
      orderBasis: "value",
      sizeInput: "",
      valueInput: "",
      price: "",
    });
    const next = { ...original, ...spotOrderDraftPatchForSizeRatio(original, context, 40) };
    expect(next.valueInput).toBe("400");
    expect(resolveSpotOrderSizeRatio(next, context)).toBe(40);
  });

  it.each([
    { side: "buy", orderBasis: "size", written: { sizeInput: "20" } },
    { side: "sell", orderBasis: "value", written: { valueInput: "800" } },
    { side: "sell", orderBasis: "size", written: { sizeInput: "40" } },
  ] as const)(
    "limit 未填价、有 mid：$side 按 $orderBasis 拖到 40% 写回非空且派生回 40（参考价回落 mid）",
    ({ side, orderBasis, written }) => {
      const context = ctx({
        mid: "20",
        availableQuote: new BigNumber("1000"),
        availableBase: new BigNumber("100"),
      });
      const original = draft({
        side,
        orderType: "limit",
        orderBasis,
        sizeInput: "",
        valueInput: "",
        price: "",
      });
      const next = { ...original, ...spotOrderDraftPatchForSizeRatio(original, context, 40) };
      expect(next).toMatchObject(written);
      expect(resolveSpotOrderSizeRatio(next, context)).toBe(40);
    },
  );

  it("limit 已填价时参考价仍取限价，不被 mid 覆盖", () => {
    const context = ctx({ mid: "20", availableQuote: new BigNumber("1000") });
    const original = draft({
      side: "buy",
      orderType: "limit",
      orderBasis: "size",
      sizeInput: "",
      price: "25",
    });
    const next = { ...original, ...spotOrderDraftPatchForSizeRatio(original, context, 50) };
    // 500 USDC ÷ 限价 25 = 20（不是按 mid 20 算出的 25）
    expect(next.sizeInput).toBe("20");
    expect(resolveSpotOrderSizeRatio(next, context)).toBe(50);
  });

  it("分母取不到时滑块为 0 且写回不抛错", () => {
    const context = ctx({ availableQuote: new BigNumber(0) });
    const original = draft({ orderBasis: "size", sizeInput: "1" });
    expect(resolveSpotOrderSizeRatio(original, context)).toBe(0);
    expect(spotOrderDraftPatchForSizeRatio(original, context, 50)).toEqual({ sizeInput: "" });
  });

  it.each([
    { valueInput: "44", availableQuote: "10000", expected: 0 },
    { valueInput: "446", availableQuote: "10000", expected: 4 },
    { valueInput: "456", availableQuote: "10000", expected: 5 },
    { valueInput: "2084", availableQuote: "10000", expected: 21 },
    { valueInput: "25", availableQuote: "1000", expected: 3 },
  ])(
    "反显按官方口径四舍五入到整数（SIGLA-1269）：$valueInput/$availableQuote → $expected",
    ({ valueInput, availableQuote, expected }) => {
      const context = ctx({ availableQuote: new BigNumber(availableQuote) });
      const original = draft({ side: "buy", orderBasis: "value", valueInput });
      expect(resolveSpotOrderSizeRatio(original, context)).toBe(expected);
    },
  );
});

describe("滑块提交 r 后派生回 r（SIGLA-1164）", () => {
  // 滑块只提交整数；派生值回不到同一整数是「滑块位置 ≠ 框里 %」的根因之一。
  it.each([
    { name: "HYPE szDecimals=2", market: hypeMarket(), markPx: "38.5" },
    { name: "PURR szDecimals=0（粗 lot）", market: purrMarket(), markPx: "4.2" },
  ])("market buy / basis=size：$name，r ∈ {1,6,19,43,99}", ({ market, markPx }) => {
    const context = ctx({
      market,
      availableQuote: new BigNumber("3178.28"),
      markPx,
      mid: markPx,
    });
    const original = draft({ side: "buy", orderType: "market", orderBasis: "size", sizeInput: "" });
    for (const r of [1, 6, 19, 43, 99]) {
      const next = { ...original, ...spotOrderDraftPatchForSizeRatio(original, context, r) };
      expect(resolveSpotOrderSizeRatio(next, context)).toBe(r);
    }
  });
});

describe("assessSpotOrderDraft — blockers", () => {
  it("数量为空 → missingSize", () => {
    const a = assessSpotOrderDraft(draft({ sizeInput: "" }), ctx());
    expect(a.canSubmit).toBe(false);
    expect(a.blockers).toContain("missingSize");
    expect(a.vars).toBeNull();
    expect(a.orderValue).toBeNull();
  });

  it("size 不对齐 lot（szDecimals=2）→ invalidSizeLot", () => {
    const a = assessSpotOrderDraft(draft({ sizeInput: "10.001" }), ctx());
    expect(a.blockers).toContain("invalidSizeLot");
  });

  it("limit 缺价格 → missingPrice", () => {
    const a = assessSpotOrderDraft(draft({ price: "" }), ctx());
    expect(a.blockers).toEqual(expect.arrayContaining(["missingPrice"]));
  });

  it("limit 价格超 5 sig figs → invalidPrice", () => {
    // szDecimals=2, spot MAX=8, maxDp=6; "20.00001" 有 7 位有效数字
    const a = assessSpotOrderDraft(draft({ price: "20.00001" }), ctx());
    expect(a.blockers).toContain("invalidPrice");
  });

  it("sell size 超可用 base → insufficientBalance", () => {
    const a = assessSpotOrderDraft(
      draft({ side: "sell", sizeInput: "200" }),
      ctx({ availableBase: new BigNumber("100") }),
    );
    expect(a.blockers).toContain("insufficientBalance");
  });

  it("buy 所需 USDC 超可用 quote → insufficientBalance", () => {
    // 10 HYPE × 20 USDC = 200 > availableQuote 100
    const a = assessSpotOrderDraft(
      draft({ sizeInput: "10", price: "20" }),
      ctx({ availableQuote: new BigNumber("100") }),
    );
    expect(a.blockers).toContain("insufficientBalance");
  });

  it("market 缺 mid → missingMid", () => {
    const a = assessSpotOrderDraft(draft({ orderType: "market", price: "" }), ctx());
    expect(a.blockers).toContain("missingMid");
    expect(a.vars).toBeNull();
  });
});

describe("assessSpotOrderDraft — ALO 穿价（判据来自 shared-kernel postOnlyCrossedSide）", () => {
  const bbo = { bid: new BigNumber("19.98"), ask: new BigNumber("20") };

  it("buy ALO 价 = best ask → postOnlyCrossesAsk，不可提交", () => {
    const a = assessSpotOrderDraft(draft({ tif: "Alo", price: "20" }), ctx({ bbo }));
    expect(a.blockers).toEqual(["postOnlyCrossesAsk"]);
    expect(a.issues).toEqual([{ code: "postOnlyCrossesAsk" }]);
    expect(a.canSubmit).toBe(false);
  });

  it("buy ALO 价低于 ask 一个 tick → 放行", () => {
    const a = assessSpotOrderDraft(draft({ tif: "Alo", price: "19.99" }), ctx({ bbo }));
    expect(a.blockers).toEqual([]);
    expect(a.canSubmit).toBe(true);
  });

  it("sell ALO 价 ≤ best bid → postOnlyCrossesBid", () => {
    const a = assessSpotOrderDraft(
      draft({ side: "sell", tif: "Alo", price: "19.98", sizeInput: "1" }),
      ctx({ bbo }),
    );
    expect(a.blockers).toEqual(["postOnlyCrossesBid"]);
  });

  it("GTC / IOC 穿价不拦（会立即成交是预期）", () => {
    for (const tif of ["Gtc", "Ioc"] as const) {
      const a = assessSpotOrderDraft(draft({ tif, price: "21" }), ctx({ bbo }));
      expect(a.blockers).toEqual([]);
    }
  });

  it("bbo 缺失 → 不拦", () => {
    const a = assessSpotOrderDraft(draft({ tif: "Alo", price: "21" }), ctx());
    expect(a.blockers).toEqual([]);
  });

  it("价格不合法时只报 invalidPrice，不叠穿价", () => {
    const a = assessSpotOrderDraft(draft({ tif: "Alo", price: "20.00001" }), ctx({ bbo }));
    expect(a.blockers).toEqual(["invalidPrice"]);
  });

  it("优先级：与价格合法性同段，先于余额 / 最小名义（同 invalidPrice 短路）", () => {
    const a = assessSpotOrderDraft(
      draft({ tif: "Alo", price: "20" }),
      ctx({ bbo, availableQuote: new BigNumber("1") }),
    );
    expect(a.blockers).toEqual(["postOnlyCrossesAsk"]);
  });

  it("Scale 的 ALO 腿不经此判据", () => {
    const a = assessSpotOrderDraft(
      draft({
        orderType: "scale",
        scaleTif: "Alo",
        tif: "Alo",
        price: "25",
        scaleStartPrice: "21",
        scaleEndPrice: "22",
        scaleTotalOrders: "2",
      }),
      ctx({ bbo }),
    );
    expect(a.blockers).not.toContain("postOnlyCrossesAsk");
  });
});

describe("assessSpotOrderDraft — Scale", () => {
  it.each(["", "0", "-1"])("Size Skew=%s 时拒绝生成可提交 intent", (scaleSizeSkew) => {
    const assessment = assessSpotOrderDraft(
      draft({
        orderType: "scale",
        sizeInput: "3",
        price: "",
        scaleStartPrice: "10",
        scaleEndPrice: "12",
        scaleTotalOrders: "3",
        scaleSizeSkew,
      }),
      ctx(),
    );

    expect(assessment).toMatchObject({
      canSubmit: false,
      vars: null,
      issues: [{ code: "invalidScaleSizeSkew" }],
    });
  });

  it("合法 Scale 草稿返回含 SpotMarket 与 TIF 的 bulk intent", () => {
    const assessment = assessSpotOrderDraft(
      draft({
        orderType: "scale",
        sizeInput: "3",
        price: "",
        scaleStartPrice: "10",
        scaleEndPrice: "12",
        scaleTotalOrders: "3",
        scaleSizeSkew: "1",
        tif: "Ioc",
        scaleTif: "Alo",
      }),
      ctx(),
    );

    expect(assessment.canSubmit).toBe(true);
    expect(assessment.blockers).toEqual([]);
    expect(assessment.effectiveSize).toBe("3");
    expect(assessment.orderValue?.toString()).toBe("33");
    expect(assessment.vars).toMatchObject({
      kind: "scale",
      market: expect.any(SpotMarket),
      side: "buy",
      size: "3",
      totalChildSize: "3",
      startPrice: "10",
      endPrice: "12",
      totalOrders: "3",
      sizeSkew: "1",
      tif: "Alo",
    });
  });

  it("intent 保留首次分配的总量，避免提交层用 floor 后合计量二次拆分", () => {
    const assessment = assessSpotOrderDraft(
      draft({
        orderType: "scale",
        sizeInput: "12",
        price: "",
        scaleStartPrice: "10",
        scaleEndPrice: "12",
        scaleTotalOrders: "3",
        scaleSizeSkew: "2",
      }),
      ctx(),
    );

    expect(assessment.scaleLadder?.suborders.map(({ size }) => size.toFixed())).toEqual([
      "2.66",
      "4",
      "5.33",
    ]);
    expect(assessment.effectiveSize).toBe("11.99");
    expect(assessment.vars).toMatchObject({
      kind: "scale",
      size: "12",
      totalChildSize: "11.99",
    });
  });

  it("空 Scale 草稿只返回字段结构 blockers", () => {
    const assessment = assessSpotOrderDraft(
      draft({ orderType: "scale", sizeInput: "", price: "" }),
      ctx(),
    );

    expect(assessment.blockers).toEqual(
      expect.arrayContaining(["missingSize", "invalidScaleRange", "invalidScaleOrders"]),
    );
    expect(assessment.vars).toBeNull();
  });

  it("任一真实 child 低于 10 USDC 时阻断", () => {
    const assessment = assessSpotOrderDraft(
      draft({
        orderType: "scale",
        sizeInput: "1.5",
        price: "",
        scaleStartPrice: "10",
        scaleEndPrice: "12",
        scaleTotalOrders: "2",
        scaleSizeSkew: "2",
      }),
      ctx(),
    );

    expect(assessment.blockers).toContain("belowScaleMinNotional");
    expect(assessment.canSubmit).toBe(false);
  });

  it("buy 按全部真实 children 名义价值校验 quote 余额", () => {
    const assessment = assessSpotOrderDraft(
      draft({
        orderType: "scale",
        sizeInput: "3",
        price: "",
        scaleStartPrice: "10",
        scaleEndPrice: "12",
        scaleTotalOrders: "3",
        scaleSizeSkew: "1",
      }),
      ctx({ availableQuote: new BigNumber("32.99") }),
    );

    expect(assessment.orderValue?.toString()).toBe("33");
    expect(assessment.blockers).toContain("insufficientBalance");
  });

  it("sell 按全部真实 children 数量校验 base 余额", () => {
    const assessment = assessSpotOrderDraft(
      draft({
        side: "sell",
        orderType: "scale",
        sizeInput: "3",
        price: "",
        scaleStartPrice: "10",
        scaleEndPrice: "12",
        scaleTotalOrders: "3",
        scaleSizeSkew: "1",
      }),
      ctx({ availableBase: new BigNumber("2.99") }),
    );

    expect(assessment.blockers).toContain("insufficientBalance");
  });
});

describe("assessSpotOrderDraft — 派生 size 截 lot（按金额 / ratio），不应判 invalidSizeLot", () => {
  it("市价卖出按 USDC 金额：11 USDC / mid 派生 size 截 lot 后可提交", () => {
    // 11 / 4.6252 = 2.37820… 截到 szDecimals=2 → 2.37，合法 lot
    const a = assessSpotOrderDraft(
      draft({
        side: "sell",
        orderType: "market",
        orderBasis: "value",
        valueInput: "11",
        sizeInput: "",
        price: "",
      }),
      ctx({ mid: "4.6252", availableBase: new BigNumber("50") }),
    );
    expect(a.blockers).not.toContain("invalidSizeLot");
    expect(a.canSubmit).toBe(true);
    expect(a.vars).toMatchObject({ kind: "market", side: "sell", size: "2.37" });
  });

  it("limit 买入按 USDC 金额：派生 size 截 lot 后可提交", () => {
    const a = assessSpotOrderDraft(
      draft({
        orderType: "limit",
        orderBasis: "value",
        valueInput: "11",
        sizeInput: "",
        price: "4.6",
      }),
      ctx({ availableQuote: new BigNumber("1000") }),
    );
    expect(a.blockers).not.toContain("invalidSizeLot");
    expect(a.canSubmit).toBe(true);
  });

  it("滑块卖出：availableBase × ratio 写回 size，随后 ratio 由 size 派生", () => {
    const context = ctx({ mid: "4.6252", availableBase: new BigNumber("49.965") });
    const original = draft({
      side: "sell",
      orderType: "market",
      orderBasis: "size",
      sizeInput: "",
      price: "",
    });
    const next = {
      ...original,
      ...spotOrderDraftPatchForSizeRatio(original, context, 41),
    } as AssessableSpotOrderDraft;
    const a = assessSpotOrderDraft(next, context);
    expect(a.blockers).not.toContain("invalidSizeLot");
    expect(a.canSubmit).toBe(true);
    expect(resolveSpotOrderSizeRatio(next, context)).toBeLessThanOrEqual(41);
  });
});

// SIGLA-1092：市价 IOC 超卖不会被 HL 拒，而是按余额部分成交（testnet oid 62052622568 卖 100 只成交 ≈20.98），
// 客户端必须预拦。买入按 mid 估值（与 100% 滑块写回同口径），不按滑点保护价。
describe("assessSpotOrderDraft — 市价单余额预校验", () => {
  const market = (overrides: Partial<AssessableSpotOrderDraft> = {}) =>
    draft({ orderType: "market", price: "", ...overrides });
  const purr = (overrides: Partial<AssessSpotOrderContext> = {}) =>
    ctx({
      market: purrMarket(),
      mid: "5",
      availableBase: new BigNumber("20.97676"),
      availableQuote: new BigNumber("500"),
      ...overrides,
    });

  it("sell size 超可用 base → insufficientBalance，不出 intent", () => {
    const a = assessSpotOrderDraft(market({ side: "sell", sizeInput: "100" }), purr());
    expect(a.blockers).toContain("insufficientBalance");
    expect(a.canSubmit).toBe(false);
    expect(a.vars).toBeNull();
  });

  it("sell size 恰好不超可用 base → 放行", () => {
    const a = assessSpotOrderDraft(
      market({ side: "sell", sizeInput: "20" }),
      purr({ availableBase: new BigNumber("20") }),
    );
    expect(a.blockers).toEqual([]);
    expect(a.vars).toMatchObject({ kind: "market", side: "sell", size: "20" });
  });

  it("buy 按 mid 估值超可用 quote → insufficientBalance", () => {
    // 5000 × 5 = 25000 > 500
    const a = assessSpotOrderDraft(market({ sizeInput: "5000" }), purr());
    expect(a.blockers).toContain("insufficientBalance");
    expect(a.vars).toBeNull();
  });

  it("buy 按 mid 估值恰好等于可用 quote → 放行（保护价 540 超余额也不拦）", () => {
    // 100 × mid 5 = 500 == availableQuote；按 8% 保护价 5.4 估值会是 540
    const a = assessSpotOrderDraft(market({ sizeInput: "100" }), purr());
    expect(a.blockers).toEqual([]);
    expect(a.vars).toMatchObject({ kind: "market", side: "buy", size: "100" });
  });

  it("buy 用 100% 滑块写回的量 → 不报 insufficientBalance（锁 mid 口径）", () => {
    const context = purr({
      mid: "4.6023",
      markPx: "4.6023",
      availableQuote: new BigNumber("123.45"),
    });
    const original = market({ sizeInput: "" });
    const { sizeInput } = spotOrderDraftPatchForSizeRatio(original, context, 100);
    const a = assessSpotOrderDraft(market({ sizeInput: sizeInput ?? "" }), context);
    expect(a.effectiveSize).toBe("26");
    expect(a.blockers).not.toContain("insufficientBalance");
    expect(a.canSubmit).toBe(true);
  });

  it("按金额买入超可用 quote → insufficientBalance", () => {
    const a = assessSpotOrderDraft(
      market({ orderBasis: "value", valueInput: "1000", sizeInput: "" }),
      purr(),
    );
    expect(a.blockers).toContain("insufficientBalance");
  });
});

describe("assessSpotOrderDraft — $10 最小名义价值（HL exchange-endpoint 规则）", () => {
  it("PURR(szDecimals=0) 市价卖出 11 USDC → floor 成 2 PURR(≈9.1 USDC) → belowMinNotional 拦截", () => {
    const a = assessSpotOrderDraft(
      draft({
        side: "sell",
        orderType: "market",
        orderBasis: "value",
        valueInput: "11",
        sizeInput: "",
        price: "",
      }),
      ctx({ market: purrMarket(), mid: "4.6023", availableBase: new BigNumber("40") }),
    );
    expect(a.effectiveSize).toBe("2");
    expect(a.blockers).toContain("belowMinNotional");
    expect(a.canSubmit).toBe(false);
    expect(a.vars).toBeNull();
  });

  it("PURR 市价卖出 14 USDC → floor 成 3 PURR(≈13.7 USDC) → 过 $10 线可提交", () => {
    const a = assessSpotOrderDraft(
      draft({
        side: "sell",
        orderType: "market",
        orderBasis: "value",
        valueInput: "14",
        sizeInput: "",
        price: "",
      }),
      ctx({ market: purrMarket(), mid: "4.6023", availableBase: new BigNumber("40") }),
    );
    expect(a.effectiveSize).toBe("3");
    expect(a.blockers).not.toContain("belowMinNotional");
    expect(a.canSubmit).toBe(true);
    expect(a.vars).toMatchObject({ kind: "market", side: "sell", size: "3" });
  });

  it("effectiveSize 暴露折算后的整数手 base size", () => {
    const a = assessSpotOrderDraft(
      draft({
        orderType: "market",
        orderBasis: "value",
        valueInput: "50",
        sizeInput: "",
        price: "",
      }),
      ctx({ market: purrMarket(), mid: "4.6023", availableQuote: new BigNumber("1000") }),
    );
    // 50 / 4.6023 = 10.86 → floor 0 = 10
    expect(a.effectiveSize).toBe("10");
  });
});

describe("assessSpotOrderDraft —— TWAP", () => {
  function twapDraft(overrides: Partial<AssessableSpotOrderDraft> = {}): AssessableSpotOrderDraft {
    return draft({
      orderType: "twap",
      sizeInput: "10",
      price: "",
      twapRunningDays: "",
      twapRunningHours: "",
      twapRunningMinutes: "30",
      ...overrides,
    });
  }

  it("时长与数量齐备时产出 twap intent（分钟数由调度派生，randomize 直传）", () => {
    const assessment = assessSpotOrderDraft(
      twapDraft({ twapRunningHours: "1", twapRunningMinutes: "30", twapRandomize: true }),
      ctx({ mid: "20", availableQuote: new BigNumber(1000) }),
    );

    expect(assessment.blockers).toEqual([]);
    expect(assessment.canSubmit).toBe(true);
    expect(assessment.vars).toMatchObject({
      kind: "twap",
      side: "buy",
      size: "10",
      minutes: 90,
      randomize: true,
    });
    expect(assessment.orderValue).toEqual(new BigNumber(200));
    expect(assessment.twapSchedule?.numberOfOrders).toBe(181);
  });

  it('草稿初态的三格（`""/""/"30"`）即合法 30 分钟', () => {
    const { twapRunningDays, twapRunningHours, twapRunningMinutes } = INITIAL_SPOT_ORDER_DRAFT;
    expect([twapRunningDays, twapRunningHours, twapRunningMinutes]).toEqual(["", "", "30"]);

    const assessment = assessSpotOrderDraft(
      twapDraft({ twapRunningDays, twapRunningHours, twapRunningMinutes }),
      ctx({ mid: "20", availableQuote: new BigNumber(1000) }),
    );
    expect(assessment.blockers).toEqual([]);
    expect(assessment.vars).toMatchObject({ kind: "twap", minutes: 30 });
  });

  it("7 天整合法，写路径 minutes = 10080（HL 受理上限，不再是 SDK 的 24h）", () => {
    const assessment = assessSpotOrderDraft(
      twapDraft({ twapRunningDays: "7", twapRunningMinutes: "" }),
      ctx({ mid: "20", availableQuote: new BigNumber(1000) }),
    );

    expect(assessment.blockers).toEqual([]);
    expect(assessment.vars).toMatchObject({ kind: "twap", minutes: 10080 });
    expect(assessment.twapSchedule?.numberOfOrders).toBe(20161);
  });

  it("时长越界（4m / 7d+1m）判 invalidTwapDuration 且不给 intent", () => {
    const tooShort = assessSpotOrderDraft(
      twapDraft({ twapRunningMinutes: "4" }),
      ctx({ mid: "20", availableQuote: new BigNumber(1000) }),
    );
    expect(tooShort.blockers).toContain("invalidTwapDuration");
    expect(tooShort.vars).toBeNull();

    const tooLong = assessSpotOrderDraft(
      twapDraft({ twapRunningDays: "7", twapRunningMinutes: "1" }),
      ctx({ mid: "20", availableQuote: new BigNumber(1000) }),
    );
    expect(tooLong.blockers).toContain("invalidTwapDuration");
    expect(tooLong.vars).toBeNull();
  });

  it("缺 mid 时判 missingMid（TWAP 按市价执行，无参考价无法预估）", () => {
    const assessment = assessSpotOrderDraft(twapDraft(), ctx());

    expect(assessment.blockers).toContain("missingMid");
    expect(assessment.vars).toBeNull();
  });

  it("买入名义价值超出可用 quote 余额时判 insufficientBalance", () => {
    const assessment = assessSpotOrderDraft(
      twapDraft({ sizeInput: "10" }),
      ctx({ mid: "20", availableQuote: new BigNumber(100) }),
    );

    expect(assessment.blockers).toContain("insufficientBalance");
    expect(assessment.canSubmit).toBe(false);
  });

  it("卖出数量超出可用 base 余额时判 insufficientBalance", () => {
    const assessment = assessSpotOrderDraft(
      twapDraft({ side: "sell", sizeInput: "10" }),
      ctx({ mid: "20", availableBase: new BigNumber(4) }),
    );

    expect(assessment.blockers).toContain("insufficientBalance");
  });

  it("按金额输入时 size 截到 szDecimals lot 后进 intent（PURR szDecimals=0）", () => {
    const assessment = assessSpotOrderDraft(
      twapDraft({ side: "sell", orderBasis: "value", sizeInput: "", valueInput: "150" }),
      ctx({
        market: purrMarket(),
        mid: "20",
        availableBase: new BigNumber(10),
      }),
    );

    expect(assessment.effectiveSize).toBe("7");
    expect(assessment.vars).toMatchObject({ kind: "twap", size: "7" });
  });

  it("总名义价值低于 100 USDC 判 belowTwapMinNotional（不再复用 $10 的 belowMinNotional）", () => {
    const assessment = assessSpotOrderDraft(
      twapDraft({ sizeInput: "4" }),
      ctx({ mid: "20", availableQuote: new BigNumber(1000) }),
    );

    expect(assessment.blockers).toEqual(["belowTwapMinNotional"]);
    expect(assessment.vars).toBeNull();
  });

  it("名义价值 $10~$99.99 也拦（SIGLA-1131 PURR 21 ≈ $96.6 场景）", () => {
    const assessment = assessSpotOrderDraft(
      twapDraft({ sizeInput: "21" }),
      ctx({ mid: "4.6", availableQuote: new BigNumber(1000) }),
    );

    expect(assessment.blockers).toEqual(["belowTwapMinNotional"]);
  });

  it("边界：99.99 拦、恰好 100 放行（BigNumber）", () => {
    const below = assessSpotOrderDraft(
      twapDraft({ sizeInput: "5" }),
      ctx({ mid: "19.998", availableQuote: new BigNumber(1000) }),
    );
    const exact = assessSpotOrderDraft(
      twapDraft({ sizeInput: "5" }),
      ctx({ mid: "20", availableQuote: new BigNumber(1000) }),
    );

    expect(below.blockers).toContain("belowTwapMinNotional");
    expect(exact.blockers).not.toContain("belowTwapMinNotional");
    expect(exact.vars).toMatchObject({ kind: "twap" });
  });

  it("limit / market 的 $10 门槛不变", () => {
    const assessment = assessSpotOrderDraft(
      draft({ orderType: "limit", sizeInput: "0.4", price: "20" }),
      ctx({ availableQuote: new BigNumber(1000) }),
    );

    expect(assessment.blockers).toContain("belowMinNotional");
  });
});

describe("assessSpotOrderDraft —— TWAP Advanced（Trigger / Max·Min）", () => {
  function advancedDraft(
    overrides: Partial<AssessableSpotOrderDraft> = {},
  ): AssessableSpotOrderDraft {
    return draft({
      orderType: "twap",
      sizeInput: "10",
      price: "",
      twapAdvancedEnabled: true,
      ...overrides,
    });
  }
  // HYPE 价格 tick：5 位有效数字、spot 小数位 = 8 - szDecimals(2) = 6。
  const withMid = ctx({ mid: "20", availableQuote: new BigNumber(1000) });

  it("buy 坍缩：Trigger + Max 进 intent，Min 被忽略；above 随 mid 方向", () => {
    const assessment = assessSpotOrderDraft(
      advancedDraft({ twapTriggerPrice: "22", twapMaxPrice: "25", twapMinPrice: "1" }),
      withMid,
    );

    expect(assessment.blockers).toEqual([]);
    expect(assessment.vars).toMatchObject({
      kind: "twap",
      trigger: { price: "22", above: true },
      priceBound: "25",
    });
  });

  it("sell 坍缩：Trigger + Min 进 intent，Max 被忽略；trigger 低于 mid → above=false", () => {
    const assessment = assessSpotOrderDraft(
      advancedDraft({
        side: "sell",
        twapTriggerPrice: "18",
        twapMaxPrice: "999",
        twapMinPrice: "15",
      }),
      withMid,
    );

    expect(assessment.blockers).toEqual([]);
    expect(assessment.vars).toMatchObject({
      trigger: { price: "18", above: false },
      priceBound: "15",
    });
  });

  it("只填 trigger：intent 不带 priceBound", () => {
    const assessment = assessSpotOrderDraft(advancedDraft({ twapTriggerPrice: "22" }), withMid);

    expect(assessment.vars).toMatchObject({ trigger: { price: "22", above: true } });
    expect(assessment.vars).not.toHaveProperty("priceBound");
  });

  it("只填 bound：intent 不带 trigger", () => {
    const assessment = assessSpotOrderDraft(advancedDraft({ twapMaxPrice: "25" }), withMid);

    expect(assessment.vars).toMatchObject({ priceBound: "25" });
    expect(assessment.vars).not.toHaveProperty("trigger");
  });

  it("勾选但都留空：等同未勾选，intent 不带 trigger / priceBound", () => {
    const assessment = assessSpotOrderDraft(advancedDraft(), withMid);

    expect(assessment.canSubmit).toBe(true);
    expect(assessment.vars).not.toHaveProperty("trigger");
    expect(assessment.vars).not.toHaveProperty("priceBound");
  });

  it("未勾选：隐藏的 trigger / bound 值不参与评估与提交", () => {
    const assessment = assessSpotOrderDraft(
      advancedDraft({ twapAdvancedEnabled: false, twapTriggerPrice: "abc", twapMaxPrice: "1" }),
      withMid,
    );

    expect(assessment.canSubmit).toBe(true);
    expect(assessment.vars).not.toHaveProperty("trigger");
    expect(assessment.vars).not.toHaveProperty("priceBound");
  });

  it("tick 非法：Trigger → invalidTwapTrigger（字段 twapTriggerPrice）", () => {
    const assessment = assessSpotOrderDraft(
      advancedDraft({ twapTriggerPrice: "22.1234567" }),
      withMid,
    );

    expect(assessment.blockers).toContain("invalidTwapTrigger");
    expect(assessment.issues).toContainEqual({
      code: "invalidTwapTrigger",
      field: "twapTriggerPrice",
    });
    expect(assessment.vars).toBeNull();
  });

  it("tick 非法：Buy 的 Max / Sell 的 Min 各自落到对应字段", () => {
    const buy = assessSpotOrderDraft(advancedDraft({ twapMaxPrice: "25.1234567" }), withMid);
    const sell = assessSpotOrderDraft(
      advancedDraft({ side: "sell", twapMinPrice: "15.1234567" }),
      withMid,
    );

    expect(buy.issues).toContainEqual({ code: "invalidTwapPriceBound", field: "twapMaxPrice" });
    expect(sell.issues).toContainEqual({ code: "invalidTwapPriceBound", field: "twapMinPrice" });
  });

  it("dead-on-arrival：Buy Max ≤ trigger / Max < mid；Sell Min ≥ trigger / Min > mid", () => {
    const buyWithTrigger = assessSpotOrderDraft(
      advancedDraft({ twapTriggerPrice: "22", twapMaxPrice: "22" }),
      withMid,
    );
    const buyNoTrigger = assessSpotOrderDraft(advancedDraft({ twapMaxPrice: "19" }), withMid);
    const sellWithTrigger = assessSpotOrderDraft(
      advancedDraft({ side: "sell", twapTriggerPrice: "18", twapMinPrice: "18" }),
      withMid,
    );
    const sellNoTrigger = assessSpotOrderDraft(
      advancedDraft({ side: "sell", twapMinPrice: "21" }),
      withMid,
    );

    for (const assessment of [buyWithTrigger, buyNoTrigger, sellWithTrigger, sellNoTrigger]) {
      expect(assessment.blockers).toContain("invalidTwapPriceBound");
      expect(assessment.vars).toBeNull();
    }
  });

  it("缺 mid：填了 trigger 无法定方向，判 invalidTwapTrigger（同时 missingMid）", () => {
    const assessment = assessSpotOrderDraft(advancedDraft({ twapTriggerPrice: "22" }), ctx());

    expect(assessment.blockers).toContain("missingMid");
    expect(assessment.blockers).toContain("invalidTwapTrigger");
  });
});
