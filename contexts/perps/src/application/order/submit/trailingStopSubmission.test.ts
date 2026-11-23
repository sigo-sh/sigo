/**
 * Trailing Stop 提交链路 worked example（SIGLA-373）。
 *
 * 判官是 `.scratch/hl-trailing-stop/FINDINGS.md`（SIGLA-540 testnet 实测，2026-09-05）：
 * 官方 gitbook 至今未发布 `trailingStop` action，本文件的 wire 断言逐字取自该实测原文。
 *
 * 覆盖 draft → 下单票裁决（经 `PerpsOrderTicketRuntime`，多/空、`%` 与 `USDC` 两档、可选 activationPx、reduce-only、
 * 精度与超可用量阻断）→ prepared submission 的 wire 映射。
 */
import { describe, expect, it } from "vitest";

import type { Cloid, CloidGenerator } from "@sigla/shared-kernel";
import { DEFAULT_MAX_SLIPPAGE_BPS } from "@sigla/trading-kernel";

import { OrderSession } from "../../../domain/entities/OrderSession";
import { PerpMarket } from "../../../domain/entities/PerpMarket";
import { Position } from "../../../domain/entities/Position";
import { TradeCapacity } from "../../../domain/entities/TradeCapacity";
import type { OrderDraft } from "../../../domain/value-objects/orderDraftTypes";
import { probeTicket, type TicketProbeContext } from "../ticket/__fixtures__/ticketProbe";
import { prepareOrderSubmission } from "./OrderSubmitter";

/** 经 runtime 测试面观察裁决（ADR-0107 决策 6）；`codes` 为一次提交尝试后可见的原因。 */
function assess(orderDraft: OrderDraft, context: TicketProbeContext) {
  const { verdict, attempted, codes } = probeTicket(orderDraft, context);
  return {
    canSubmit: verdict.canSubmit,
    vars: verdict.canSubmit ? verdict.vars : null,
    button: verdict.button,
    before: verdict.feedback,
    feedback: attempted.feedback,
    codes,
  };
}

function makeSession(): OrderSession {
  let index = 1;
  const cloidGen: CloidGenerator = {
    next: () => {
      const cloid = `0x${index.toString(16).padStart(32, "0")}` as Cloid;
      index += 1;
      return cloid;
    },
  };
  return new OrderSession({ cloidGen });
}

/** FINDINGS 用的就是 ETH（asset 4，szDecimals 4）。 */
function ethMarket(): PerpMarket {
  return new PerpMarket({
    coin: "ETH",
    assetIndex: 4,
    szDecimals: 4,
    maxLeverage: 25,
    onlyIsolated: false,
    isDelisted: false,
  });
}

function draft(overrides: Partial<OrderDraft> = {}): OrderDraft {
  return {
    side: "buy",
    tab: "trailingStop",
    orderBasis: "size",
    sizeInput: "0.0045",
    valueInput: "",
    marginInput: "",
    price: "",
    triggerPrice: "",
    tif: "Gtc",
    reduceOnly: false,
    tpsl: {
      enabled: false,
      tpTriggerPrice: "",
      slTriggerPrice: "",
      tpGain: "",
      slLoss: "",
      amountUnit: "%",
      tpInputSource: "trigger",
      slInputSource: "trigger",
    },
    twapRunningDays: "",
    twapRunningHours: "",
    twapRunningMinutes: "30",
    twapRandomize: false,
    twapAdvancedEnabled: false,
    twapTriggerPrice: "",
    twapMaxPrice: "",
    twapMinPrice: "",
    scaleStartPrice: "",
    scaleEndPrice: "",
    scaleTotalOrders: "",
    scaleSizeSkew: "1",
    trailingRetracement: "20",
    trailingRetracementUnit: "percent",
    trailingActivationEnabled: false,
    trailingActivationPrice: "",
    ...overrides,
  };
}

function ctx(overrides: Partial<TicketProbeContext> = {}): TicketProbeContext {
  return {
    market: ethMarket(),
    leverage: 10,
    marginMode: "cross",
    canUseTradingMode: true,
    maxSlippageBps: DEFAULT_MAX_SLIPPAGE_BPS,
    mark: "2418.9",
    mid: "2418.9",
    ...overrides,
  };
}

describe("PerpsOrderTicketRuntime 裁决 — Trailing Stop 可提交", () => {
  it("Trailing Stop 是已接写路径的 tab（不再是 unsupportedTab 死入口）", () => {
    const a = assess(draft(), ctx());
    expect(a.codes).not.toContain("unsupportedTab");
    expect(a.canSubmit).toBe(true);
  });

  it("% 档 + 无 activation + Buy/Long → pct 判别分支、activationPrice 为 null（FINDINGS 变体 1）", () => {
    const a = assess(draft({ side: "buy" }), ctx());
    expect(a.vars).toEqual({
      kind: "trailingStop",
      market: expect.any(PerpMarket),
      side: "buy",
      size: "0.0045",
      retracement: { kind: "percent", percent: "20" },
      activationPrice: null,
      reduceOnly: false,
    });
  });

  it("USDC 档 + activation price + Sell/Short → px 判别分支（FINDINGS 变体 2）", () => {
    const a = assess(
      draft({
        side: "sell",
        trailingRetracement: "300",
        trailingRetracementUnit: "absolute",
        trailingActivationEnabled: true,
        trailingActivationPrice: "2600",
      }),
      ctx(),
    );
    expect(a.canSubmit).toBe(true);
    expect(a.vars).toMatchObject({
      kind: "trailingStop",
      side: "sell",
      retracement: { kind: "absolute", priceDelta: "300" },
      activationPrice: "2600",
    });
  });

  it("reduce-only 减仓（FINDINGS 变体 3 的方向派生同一条 action，只差 reduceOnly）", () => {
    const position = new Position({
      coin: "ETH",
      signedSize: "-0.1",
      entryPrice: "2400",
      leverage: 10,
      marginMode: "cross",
    });
    const a = assess(
      draft({ side: "buy", reduceOnly: true, sizeInput: "0.1" }),
      ctx({ account: { findPosition: () => position } as never }),
    );
    expect(a.canSubmit).toBe(true);
    expect(a.vars).toMatchObject({ kind: "trailingStop", side: "buy", reduceOnly: true });
  });

  it("勾了 activation 后又取消勾选 → activationPx 回 null（不带走隐藏输入）", () => {
    const a = assess(
      draft({ trailingActivationEnabled: false, trailingActivationPrice: "2600" }),
      ctx(),
    );
    expect(a.vars).toMatchObject({ activationPrice: null });
  });
});

describe("PerpsOrderTicketRuntime 裁决 — Trailing Stop 阻断", () => {
  it("回撤为空 → missingTrailingRetracement，但按钮仍可点（与空数量同口径）", () => {
    const a = assess(draft({ trailingRetracement: "" }), ctx());
    expect(a.canSubmit).toBe(false);
    expect(a.codes).toContain("missingTrailingRetracement");
    expect(a.button).toBe("attemptable");
    // 空必填：尝试前不亮红。
    expect(a.before.has("trailingRetracement")).toBe(false);
  });

  it.each([
    ["NaN", "abc"],
    ["零", "0"],
    ["负数", "-5"],
    ["超过 wire 的 4 位小数", "20.00001"],
  ])("回撤 %s → invalidTrailingRetracement，立即亮出、按钮仍可尝试", (_label, value) => {
    const a = assess(draft({ trailingRetracement: value }), ctx());
    expect(a.codes).toContain("invalidTrailingRetracement");
    expect(a.button).toBe("attemptable");
    expect(a.before.get("trailingRetracement")?.code).toBe("invalidTrailingRetracement");
    expect(a.vars).toBeNull();
  });

  it("勾了 activation 但没填价 → missingTrailingActivationPrice", () => {
    const a = assess(
      draft({ trailingActivationEnabled: true, trailingActivationPrice: "" }),
      ctx(),
    );
    expect(a.codes).toContain("missingTrailingActivationPrice");
    expect(a.button).toBe("attemptable");
  });

  it("activation price 超 HL 价格精度（5 sig figs）→ invalidTrailingActivationPrice", () => {
    const a = assess(
      draft({ trailingActivationEnabled: true, trailingActivationPrice: "2600.12345" }),
      ctx(),
    );
    expect(a.codes).toContain("invalidTrailingActivationPrice");
    expect(a.canSubmit).toBe(false);
  });

  it("数量超 lot 精度 → invalidSizeLot（与其它 tab 同一条精度闸）", () => {
    const a = assess(draft({ sizeInput: "0.000001" }), ctx());
    expect(a.codes).toContain("invalidSizeLot");
  });

  it("超过该方向服务端可下量 → insufficientMargin（官方按钮文案 Not Enough Margin）", () => {
    const capacity = new TradeCapacity({
      coin: "ETH",
      markPx: "2418.9",
      tradingMode: { leverage: 10, marginMode: "cross" },
      availableToTrade: ["10", "10"],
      maxTradeSzs: ["0.001", "0.001"],
    });
    const a = assess(draft({ sizeInput: "999" }), ctx({ capacity }));
    expect(a.codes).toContain("insufficientMargin");
    expect(a.canSubmit).toBe(false);
  });

  it("issue 落在自己的表单字段上（壳据此选格子印原因）", () => {
    const a = assess(draft({ trailingRetracement: "-5", trailingActivationEnabled: true }), ctx());
    expect(a.feedback.get("trailingRetracement")).toEqual({
      code: "invalidTrailingRetracement",
      field: "trailingRetracement",
    });
    expect(a.feedback.get("trailingActivationPrice")).toEqual({
      code: "missingTrailingActivationPrice",
      field: "trailingActivationPrice",
    });
  });
});

describe("prepareOrderSubmission — Trailing Stop wire 映射", () => {
  function prepared(overrides: Partial<OrderDraft> = {}) {
    const assessment = assess(draft(overrides), ctx());
    if (assessment.vars === null || assessment.vars.kind === "chase") {
      throw new Error("Expected trailing stop vars");
    }
    return prepareOrderSubmission(assessment.vars, makeSession());
  }

  it("走独立的 trailingStop action（不是 order 也不是 twap）", () => {
    expect(prepared()).toMatchObject({
      action: "trailingStop",
      side: "buy",
      size: "0.0045",
      retracement: { kind: "percent", percent: "20" },
      activationPrice: null,
      reduceOnly: false,
    });
  });

  it("activation price 经 PerpMarket.formatPrice 出 HL 合法价", () => {
    expect(
      prepared({
        trailingActivationEnabled: true,
        trailingActivationPrice: "2600",
      }),
    ).toMatchObject({ activationPrice: "2600" });
  });

  it("不分配 cloid（无 OrderSession 乐观态，同 TWAP 不同于 scale）", () => {
    const session = makeSession();
    const assessment = assess(draft(), ctx());
    if (assessment.vars === null || assessment.vars.kind === "chase") {
      throw new Error("Expected trailing stop vars");
    }
    prepareOrderSubmission(assessment.vars, session);
    expect(prepared()).not.toHaveProperty("entries");
  });
});
