import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import {
  OUTCOME_MIN_NOTIONAL,
  OUTCOME_SZ_DECIMALS,
  OutcomeMarket,
} from "../../domain/entities/OutcomeMarket";
import {
  assessOutcomeOrderDraft,
  type AssessOutcomeOrderContext,
  type OutcomeOrderDraft,
} from "./OutcomeOrderAssessment";

function akami(): OutcomeMarket {
  return new OutcomeMarket({
    outcomeId: 7003,
    name: "Akami",
    questionName: "Q",
    quoteToken: "USDH",
    szDecimals: OUTCOME_SZ_DECIMALS,
    minNotional: OUTCOME_MIN_NOTIONAL,
  });
}

function draft(overrides: Partial<OutcomeOrderDraft> = {}): OutcomeOrderDraft {
  return {
    side: "buy",
    outcomeSide: "yes",
    orderType: "limit",
    orderBasis: "size",
    sizeInput: "30",
    valueInput: "",
    price: "0.5",
    tif: "Gtc",
    ...overrides,
  };
}

function ctx(overrides: Partial<AssessOutcomeOrderContext> = {}): AssessOutcomeOrderContext {
  return {
    market: akami(),
    availableQuote: new BigNumber("1000"),
    availableShares: new BigNumber("100"),
    ...overrides,
  };
}

describe("assessOutcomeOrderDraft — 合法草稿", () => {
  it("合法 limit buy Yes → canSubmit，vars 带 outcomeSide，info 行齐", () => {
    const a = assessOutcomeOrderDraft(draft(), ctx());
    expect(a.canSubmit).toBe(true);
    expect(a.blockers).toEqual([]);
    expect(a.vars).toMatchObject({
      kind: "limit",
      side: "buy",
      outcomeSide: "yes",
      size: "30",
      price: "0.5",
      tif: "Gtc",
    });
    expect(a.orderValue).toBe("15"); // 30 × 0.5
    expect(a.payoutIfWin).toBe("30"); // 持 30 份 → 获胜派付 30 quoteToken
  });

  it.each(["Gtc", "Ioc", "Alo"] as const)("limit vars.tif 原样透传草稿 %s", (tif) => {
    const a = assessOutcomeOrderDraft(draft({ tif }), ctx());
    expect(a.vars).toMatchObject({ kind: "limit", tif });
  });

  it("合法 limit sell No → canSubmit（卖 No token）", () => {
    const a = assessOutcomeOrderDraft(draft({ side: "sell", outcomeSide: "no" }), ctx());
    expect(a.canSubmit).toBe(true);
    expect(a.vars).toMatchObject({ kind: "limit", side: "sell", outcomeSide: "no" });
  });

  it("market buy + mid → market intent，默认滑点 800bps", () => {
    const a = assessOutcomeOrderDraft(
      draft({ orderType: "market", price: "" }),
      ctx({ mid: "0.5" }),
    );
    expect(a.canSubmit).toBe(true);
    expect(a.vars).toMatchObject({ kind: "market", mid: "0.5", slippageBps: 800 });
  });
});

describe("assessOutcomeOrderDraft — blockers", () => {
  it("数量为空 → missingSize", () => {
    const a = assessOutcomeOrderDraft(draft({ sizeInput: "" }), ctx());
    expect(a.blockers).toContain("missingSize");
    expect(a.vars).toBeNull();
  });

  it("整数 lot 的限价单拒绝 20.5，不发布非法提交参数", () => {
    const a = assessOutcomeOrderDraft(draft({ sizeInput: "20.5" }), ctx());
    expect(a.blockers).toContain("invalidSizeLot");
    expect(a.vars).toBeNull();
  });

  it("limit 缺价格 → missingPrice（空必填，与非法价分开）", () => {
    const a = assessOutcomeOrderDraft(draft({ price: "" }), ctx());
    expect(a.blockers).toContain("missingPrice");
    expect(a.blockers).not.toContain("invalidPrice");
  });

  it("limit 价 ≥ 1 → invalidPrice（outcome 价区间 0~1）", () => {
    const a = assessOutcomeOrderDraft(draft({ price: "1.2" }), ctx());
    expect(a.blockers).toContain("invalidPrice");
  });

  it("market 缺 mid → missingMid", () => {
    const a = assessOutcomeOrderDraft(draft({ orderType: "market", price: "" }), ctx());
    expect(a.blockers).toContain("missingMid");
  });

  it("sell size 超持仓 share → insufficientBalance（不能裸卖空）", () => {
    const a = assessOutcomeOrderDraft(
      draft({ side: "sell", sizeInput: "200" }),
      ctx({ availableShares: new BigNumber("100") }),
    );
    expect(a.blockers).toContain("insufficientBalance");
  });

  it("market sell 也拦持仓上限（市价不裸卖空）", () => {
    const a = assessOutcomeOrderDraft(
      draft({ side: "sell", orderType: "market", price: "", sizeInput: "200" }),
      ctx({ mid: "0.5", availableShares: new BigNumber("100") }),
    );
    expect(a.blockers).toContain("insufficientBalance");
  });

  it("buy limit 所需 quoteToken 超可用 → insufficientBalance", () => {
    // 30 × 0.5 = 15 > availableQuote 10
    const a = assessOutcomeOrderDraft(draft(), ctx({ availableQuote: new BigNumber("10") }));
    expect(a.blockers).toContain("insufficientBalance");
  });

  it("名义价值低于 minNotional → belowMinNotional", () => {
    // 1 份 × 0.5 = 0.5 < 1
    const a = assessOutcomeOrderDraft(draft({ sizeInput: "1" }), ctx());
    expect(a.blockers).toContain("belowMinNotional");
    expect(a.canSubmit).toBe(false);
  });
});

describe("assessOutcomeOrderDraft — 按金额派生 size，quoteToken 计价", () => {
  it.each([
    [0, "13", "9.828"],
    [1, "13.5", "10.206"],
    [2, "13.51", "10.21356"],
  ])(
    "市场实体精度 %i：份额 %s、成本 %s（仅验证注入能力，不冒充真实 metadata）",
    (szDecimals, size, value) => {
      const a = assessOutcomeOrderDraft(
        draft({ orderType: "market", orderBasis: "value", valueInput: "10.22", sizeInput: "" }),
        ctx({ market: new OutcomeMarket({ ...akami(), szDecimals }), mid: "0.7" }),
      );
      expect(a.vars?.size).toBe(size);
      expect(a.orderValue).toBe(value);
    },
  );

  it("0.3 金额 / 0.1 限价精确得到 3 份，不因浮点误差少一 lot", () => {
    const a = assessOutcomeOrderDraft(
      draft({ orderBasis: "value", valueInput: "0.3", sizeInput: "", price: "0.1" }),
      ctx(),
    );
    expect(a.effectiveSize).toBe("3");
    expect(a.orderValue).toBe("0.3");
  });

  it("市价买按滑点限价折算整数 lot，最大花费不超过 10.22 预算", () => {
    const a = assessOutcomeOrderDraft(
      draft({ orderType: "market", orderBasis: "value", valueInput: "10.22", sizeInput: "" }),
      ctx({ mid: "0.7" }),
    );
    expect(a.canSubmit).toBe(true);
    expect(a.vars).toMatchObject({ kind: "market", size: "13" });
    expect(a.effectiveSize).toBe("13");
    expect(a.orderValue).toBe("9.828");
  });

  it("limit 买入按 quoteToken 金额：15 / 0.5 = 30 份，截 lot 后可提交", () => {
    const a = assessOutcomeOrderDraft(
      draft({ orderBasis: "value", valueInput: "15", sizeInput: "", price: "0.5" }),
      ctx(),
    );
    expect(a.blockers).not.toContain("invalidSizeLot");
    expect(a.effectiveSize).toBe("30");
    expect(a.canSubmit).toBe(true);
  });
});
