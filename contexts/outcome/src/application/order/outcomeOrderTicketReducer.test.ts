import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import {
  OUTCOME_MIN_NOTIONAL,
  OUTCOME_SZ_DECIMALS,
  OutcomeMarket,
} from "../../domain/entities/OutcomeMarket";
import type { OutcomeOrderDraft } from "./OutcomeOrderAssessment";
import { reduceOutcomeOrderTicket } from "./outcomeOrderTicketReducer";

const market = new OutcomeMarket({
  outcomeId: 7003,
  name: "Akami",
  questionName: "Q",
  quoteToken: "USDH",
  szDecimals: OUTCOME_SZ_DECIMALS,
  minNotional: OUTCOME_MIN_NOTIONAL,
});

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

const context = {
  market,
  availableQuote: new BigNumber("100"),
  availableShares: new BigNumber("40"),
  mid: "0.4",
};

function bookLevel(
  column: "price" | "size" | "total",
  px: string,
  total: string,
  unit: "base" | "quote" = "base",
) {
  return { level: { px, total }, side: "bid" as const, column, unit };
}

describe("reduceOutcomeOrderTicket", () => {
  it("applySizeRatio 只写当前 size 输入，不保存 ratio", () => {
    const next = reduceOutcomeOrderTicket(draft(), { type: "applySizeRatio", ratio: 50 }, context);

    expect(next).toMatchObject({ orderBasis: "size", sizeInput: "100", valueInput: "" });
    expect(next).not.toHaveProperty("sizeRatio");
  });

  it("切买卖腿与 Yes/No 腿时原子清空数量，保留价格", () => {
    const sell = reduceOutcomeOrderTicket(draft(), { type: "chooseSide", side: "sell" }, context);
    const no = reduceOutcomeOrderTicket(
      draft(),
      { type: "chooseOutcomeSide", outcomeSide: "no" },
      context,
    );

    expect(sell).toMatchObject({ side: "sell", sizeInput: "", valueInput: "", price: "0.5" });
    expect(no).toMatchObject({ outcomeSide: "no", sizeInput: "", valueInput: "", price: "0.5" });
  });

  it("重复选择当前腿保持草稿引用，提交编排不会提前清空输入", () => {
    const current = draft();

    expect(reduceOutcomeOrderTicket(current, { type: "chooseSide", side: "buy" }, context)).toBe(
      current,
    );
    expect(
      reduceOutcomeOrderTicket(current, { type: "chooseOutcomeSide", outcomeSide: "yes" }, context),
    ).toBe(current);
  });

  it("切订单类型与提交成功清空价格和两种数量输入", () => {
    const valueDraft = draft({ orderBasis: "value", sizeInput: "", valueInput: "15" });
    expect(
      reduceOutcomeOrderTicket(
        valueDraft,
        { type: "switchOrderType", orderType: "market" },
        context,
      ),
    ).toMatchObject({ orderType: "market", price: "", sizeInput: "", valueInput: "" });
    expect(
      reduceOutcomeOrderTicket(valueDraft, { type: "clearAfterSubmit" }, context),
    ).toMatchObject({ price: "", sizeInput: "", valueInput: "" });
  });

  it("盘口点价把市价买降级为 limit：口径纠回份额并清空金额输入", () => {
    const marketBuy = draft({
      orderType: "market",
      orderBasis: "value",
      sizeInput: "",
      valueInput: "15",
      price: "",
    });
    const limit = reduceOutcomeOrderTicket(
      marketBuy,
      { type: "takeBookLevel", level: bookLevel("price", "0.6", "50") },
      context,
    );

    expect(limit).toMatchObject({
      orderType: "limit",
      orderBasis: "size",
      price: "0.6",
      sizeInput: "",
      valueInput: "",
    });
  });

  it("计价口径由类型 × 方向决定：市价买按金额，限价 / 市价卖按份额", () => {
    const marketBuy = reduceOutcomeOrderTicket(
      draft(),
      { type: "switchOrderType", orderType: "market" },
      context,
    );
    const marketSell = reduceOutcomeOrderTicket(
      marketBuy,
      { type: "chooseSide", side: "sell" },
      context,
    );
    const backToLimit = reduceOutcomeOrderTicket(
      marketBuy,
      { type: "switchOrderType", orderType: "limit" },
      context,
    );

    expect(marketBuy.orderBasis).toBe("value");
    expect(marketSell.orderBasis).toBe("size");
    expect(backToLimit.orderBasis).toBe("size");
  });

  it("与规则冲突的 switchSizeBasis 被纠回份额口径", () => {
    const current = draft();

    expect(
      reduceOutcomeOrderTicket(current, { type: "switchSizeBasis", basis: "value" }, context),
    ).toMatchObject({ orderBasis: "size", sizeInput: "", valueInput: "" });
  });

  // 夹取沿 SIGLA-1112 spot 口径（夹到可下量），刻意偏离官方「全量回填、按钮拦」。
  describe("takeBookLevel 逐列回填（SIGLA-1113）", () => {
    it("Price 列只改价，数量框保留原值", () => {
      expect(
        reduceOutcomeOrderTicket(
          draft(),
          { type: "takeBookLevel", level: bookLevel("price", "0.6", "50") },
          context,
        ),
      ).toMatchObject({ orderType: "limit", price: "0.6", orderBasis: "size", sizeInput: "30" });
    });

    it.each([
      ["size", "50", "50"],
      ["total", "50", "50"],
      ["size", "500", "200"],
      ["total", "1000", "200"],
    ] as const)(
      "买：%s 列回价 + 累计份额 %s，夹到 availableQuote÷档位价 ⇒ %s",
      (column, total, size) => {
        expect(
          reduceOutcomeOrderTicket(
            draft(),
            { type: "takeBookLevel", level: bookLevel(column, "0.5", total) },
            context,
          ),
        ).toMatchObject({ price: "0.5", orderBasis: "size", sizeInput: size, valueInput: "" });
      },
    );

    it("买：夹取按被点档位价（非草稿价）算，floor 到 szDecimals", () => {
      expect(
        reduceOutcomeOrderTicket(
          draft({ price: "0.9" }),
          { type: "takeBookLevel", level: bookLevel("size", "0.3", "1000") },
          context,
        ),
      ).toMatchObject({ price: "0.3", sizeInput: "333" });
    });

    it.each([
      ["size", "25", "25"],
      ["total", "100", "40"],
    ] as const)("卖：%s 列累计 %s，夹到 availableShares ⇒ %s", (column, total, size) => {
      expect(
        reduceOutcomeOrderTicket(
          draft({ side: "sell" }),
          { type: "takeBookLevel", level: bookLevel(column, "0.5", total) },
          context,
        ),
      ).toMatchObject({ side: "sell", price: "0.5", orderBasis: "size", sizeInput: size });
    });

    it("盘口显示单位为 quote 时仍回 shares（限价恒按份额）", () => {
      expect(
        reduceOutcomeOrderTicket(
          draft(),
          { type: "takeBookLevel", level: bookLevel("total", "0.5", "50", "quote") },
          context,
        ),
      ).toMatchObject({ orderBasis: "size", sizeInput: "50", valueInput: "" });
    });

    it("可下量为 0 ⇒ 数量为空", () => {
      expect(
        reduceOutcomeOrderTicket(
          draft({ side: "sell" }),
          { type: "takeBookLevel", level: bookLevel("size", "0.5", "50") },
          { ...context, availableShares: new BigNumber(0) },
        ),
      ).toMatchObject({ price: "0.5", sizeInput: "" });
      expect(
        reduceOutcomeOrderTicket(
          draft(),
          { type: "takeBookLevel", level: bookLevel("total", "0.5", "50") },
          { ...context, availableQuote: new BigNumber(0) },
        ),
      ).toMatchObject({ price: "0.5", sizeInput: "" });
    });

    it("transition context 为 null ⇒ 只回价", () => {
      expect(
        reduceOutcomeOrderTicket(
          draft(),
          { type: "takeBookLevel", level: bookLevel("size", "0.5", "50") },
          null,
        ),
      ).toMatchObject({ price: "0.5", sizeInput: "30" });
    });

    it("市价买点 Size 列：切 limit、口径落份额并回填累计", () => {
      expect(
        reduceOutcomeOrderTicket(
          draft({ orderType: "market", orderBasis: "value", sizeInput: "", valueInput: "15" }),
          { type: "takeBookLevel", level: bookLevel("size", "0.5", "50") },
          context,
        ),
      ).toMatchObject({
        orderType: "limit",
        orderBasis: "size",
        price: "0.5",
        sizeInput: "50",
        valueInput: "",
      });
    });
  });

  describe("TIF", () => {
    it("setTimeInForce 写入草稿 tif", () => {
      expect(
        reduceOutcomeOrderTicket(draft(), { type: "setTimeInForce", timeInForce: "Alo" }, context),
      ).toMatchObject({ tif: "Alo" });
    });

    it("restorePreferences 恢复持久化 TIF；同值保持引用", () => {
      const restored = reduceOutcomeOrderTicket(
        draft(),
        { type: "restorePreferences", preferences: { timeInForce: "Ioc" } },
        null,
      );
      expect(restored).toMatchObject({ tif: "Ioc" });
      expect(
        reduceOutcomeOrderTicket(
          restored,
          { type: "restorePreferences", preferences: { timeInForce: "Ioc" } },
          null,
        ),
      ).toBe(restored);
    });

    it("切订单类型 / 提交后清空不丢 TIF", () => {
      const alo = draft({ tif: "Alo" });
      expect(reduceOutcomeOrderTicket(alo, { type: "clearAfterSubmit" }, null).tif).toBe("Alo");
      expect(
        reduceOutcomeOrderTicket(alo, { type: "switchOrderType", orderType: "market" }, context)
          .tif,
      ).toBe("Alo");
    });
  });
});
