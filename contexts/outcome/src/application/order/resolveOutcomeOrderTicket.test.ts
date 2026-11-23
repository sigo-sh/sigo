import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import {
  OUTCOME_MIN_NOTIONAL,
  OUTCOME_SZ_DECIMALS,
  OutcomeMarket,
} from "../../domain/entities/OutcomeMarket";
import type { OutcomeOrderDraft } from "./OutcomeOrderAssessment";
import { resolveOutcomeOrderTicket } from "./resolveOutcomeOrderTicket";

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

function resolve(
  overrides: Partial<OutcomeOrderDraft> = {},
  options: {
    readonly attempted?: boolean;
    readonly writerReady?: boolean;
    readonly mid?: string | undefined;
    readonly availableQuote?: string;
  } = {},
) {
  const attempted = options.attempted ?? false;
  const mid = "mid" in options ? options.mid : "0.5";
  return resolveOutcomeOrderTicket({
    draft: draft(overrides),
    market,
    availableQuote: new BigNumber(options.availableQuote ?? "100"),
    availableShares: new BigNumber("40"),
    attempted: { buy: attempted, sell: attempted },
    ...(options.writerReady !== undefined ? { writerReady: options.writerReady } : {}),
    ...(mid !== undefined ? { mid } : {}),
  });
}

describe("resolveOutcomeOrderTicket", () => {
  it("市价买的可买量、比例、footer 与预算提交上限一致，买入手续费恒零", () => {
    const ticket = resolve(
      { orderType: "market", orderBasis: "value", valueInput: "10.22", sizeInput: "" },
      { mid: "0.7", availableQuote: "10.22" },
    );
    expect(ticket.buy.maxSize.toFixed()).toBe("13");
    expect(ticket.fields.sizeRatio).toBe(96.16);
    expect(ticket.buy.footer.orderValue).toEqual({ kind: "value", value: "9.828" });
    // 订单价值 = 数量 × 实际提交价（mid 0.7 上调 8% → 0.756）。
    expect(ticket.buy.footer.executionPrice).toEqual({ kind: "value", value: "0.756" });
    expect(ticket.fields.feeRates).toEqual({ takerRate: "0", makerRate: "0" });
  });

  it("verdict 只发布呈现态，不再含 blocker 集合", () => {
    const ticket = resolve({ sizeInput: "", price: "" });
    expect(ticket.buy).not.toHaveProperty("blockers");
    expect(ticket.buy).not.toHaveProperty("issues");
    expect(ticket.buy.confirmation).toBeNull();
  });

  it("空必填：尝试前不亮、按钮可尝试；尝试后两格都亮", () => {
    const before = resolve({ sizeInput: "", price: "" });
    expect(before.buy.button).toBe("attemptable");
    expect(before.buy.reason).toEqual({ code: "missingSize", field: "size" });
    expect(before.buy.feedback.size).toBe(0);

    const after = resolve({ sizeInput: "", price: "" }, { attempted: true });
    expect([...after.buy.feedback.keys()].sort()).toEqual(["price", "size"]);
    expect(after.buy.feedback.get("price")?.code).toBe("missingPrice");
  });

  it("focus 取视觉顺序第一个空必填（限价：价格在数量之上）", () => {
    const limit = resolve({ sizeInput: "", price: "" });
    expect(limit.attempts.buy).toEqual({
      focus: "price",
      issue: { code: "missingPrice", field: "price" },
    });
    const market = resolve({
      orderType: "market",
      orderBasis: "value",
      sizeInput: "",
      valueInput: "",
    });
    expect(market.attempts.buy?.focus).toBe("size");
  });

  it("无空必填时 focus 落主原因所在字段；填了但非法立刻亮", () => {
    const ticket = resolve({ sizeInput: "30.05" });
    expect(ticket.buy.feedback.get("size")?.code).toBe("invalidSizeLot");
    expect(ticket.attempts.buy).toEqual({
      focus: "size",
      issue: { code: "invalidSizeLot", field: "size" },
    });
  });

  it("reason 优先级：空数量 > 空价 > 非法 > 余额不足 > 最小名义价值", () => {
    expect(resolve({ sizeInput: "", price: "" }).buy.reason?.code).toBe("missingSize");
    expect(resolve({ price: "" }).buy.reason?.code).toBe("missingPrice");
    expect(resolve({ sizeInput: "30.05", price: "1.2" }).buy.reason?.code).toBe("invalidSizeLot");
    expect(resolve({ sizeInput: "300" }).buy.reason?.code).toBe("insufficientBalance");
    expect(resolve({ sizeInput: "1" }).buy.reason?.code).toBe("belowMinNotional");
  });

  it("余额不足 / 低于最小名义价值：可点且立刻亮在数量格", () => {
    const ticket = resolve({ sizeInput: "300" });
    expect(ticket.buy.button).toBe("attemptable");
    expect(ticket.buy.feedback.get("size")?.code).toBe("insufficientBalance");
  });

  it("只有 missingMid / writerNotReady 让按钮不可用", () => {
    const noMid = resolve(
      { orderType: "market", orderBasis: "value", sizeInput: "", valueInput: "" },
      {
        mid: undefined,
      },
    );
    expect(noMid.buy.button).toBe("unavailable");
    expect(noMid.buy.reason?.code).toBe("missingMid");

    const notReady = resolve({}, { writerReady: false });
    expect(notReady.buy.canSubmit).toBe(false);
    expect(notReady.buy.button).toBe("unavailable");
    expect(notReady.buy.reason?.code).toBe("writerNotReady");
    expect(notReady.buy.formFeedback).toEqual([]);
  });

  it("footer 发布值状态：空数量时 unknown，有派付时给回报率", () => {
    const empty = resolve({ sizeInput: "" });
    expect(empty.buy.footer.orderValue).toEqual({ kind: "unknown" });
    expect(empty.buy.footer.potentialReturn).toEqual({ kind: "unknown" });

    const filled = resolve();
    expect(filled.buy.footer.orderValue).toEqual({ kind: "value", value: "15" });
    const ret = filled.buy.footer.potentialReturn;
    expect(ret.kind === "value" && ret.value.toFixed()).toBe("1");
  });

  it.each(["yes", "no"] as const)(
    "%s 腿分别坍缩出带正确 outcomeSide 的买卖 vars",
    (outcomeSide) => {
      const ticket = resolve({ outcomeSide });

      expect(ticket.buy.canSubmit).toBe(true);
      expect(ticket.sell.canSubmit).toBe(true);
      if (!ticket.buy.canSubmit || !ticket.sell.canSubmit) {
        throw new Error("expected submittable verdicts");
      }
      expect(ticket.buy.vars).toMatchObject({ side: "buy", outcomeSide });
      expect(ticket.sell.vars).toMatchObject({ side: "sell", outcomeSide });
    },
  );

  it("sizeRatio 从当前输入派生，买卖腿 Max 分别取 quote 预算与所持 share", () => {
    const buy = resolve({ side: "buy", sizeInput: "100" });
    const sell = resolve({ side: "sell", sizeInput: "20" });

    expect(buy.fields.sizeRatio).toBe(50);
    expect(buy.buy.maxSize.toFixed()).toBe("200");
    expect(sell.fields.sizeRatio).toBe(50);
    expect(sell.sell.maxSize.toFixed()).toBe("40");
  });
});
