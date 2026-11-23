import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { DEFAULT_MAX_SLIPPAGE_BPS } from "@sigla/trading-kernel";

import { PerpMarket } from "../../../domain/entities/PerpMarket";
import { TradeCapacity } from "../../../domain/entities/TradeCapacity";
import type { OrderDraft } from "../../../domain/value-objects/orderDraftTypes";
import { probeTicket, type TicketProbeContext } from "./__fixtures__/ticketProbe";

/**
 * PerpsOrderTicketRuntime —— 逐侧裁决（canSubmit / vars / 原因 / 字段反馈）的 runtime 测试面。
 *
 * 由原 `OrderSubmission.test.ts` 直测 `assessOrderDraft` 的用例改写而来（ADR-0107 决策 6 /
 * Addendum B5）：输入经 runtime 发布，`codes` 是一次提交尝试后可观察到的问题（主原因 + 各字段
 * 首条 + 表单级），同一字段被更高优先级遮住的问题不再可见。
 */

function assess(orderDraft: OrderDraft, context: TicketProbeContext) {
  const { verdict, attempted, codes } = probeTicket(orderDraft, context);
  return {
    canSubmit: verdict.canSubmit,
    vars: verdict.canSubmit ? verdict.vars : null,
    button: verdict.button,
    reason: verdict.reason,
    // 预览有无语义只经 footer 值状态可观察：挡预览时 Order Value 落 unknown。
    previewable: verdict.footer.orderValue.kind !== "unknown",
    feedback: attempted.feedback,
    formFeedback: attempted.formFeedback,
    codes,
  };
}

function btcMarket(): PerpMarket {
  return new PerpMarket({
    coin: "BTC",
    assetIndex: 0,
    szDecimals: 3,
    maxLeverage: 50,
    onlyIsolated: false,
    isDelisted: false,
  });
}

function draft(overrides: Partial<OrderDraft> = {}): OrderDraft {
  return {
    side: "buy",
    tab: "limit",
    orderBasis: "size",
    sizeInput: "1",
    valueInput: "",
    marginInput: "",
    price: "50000",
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
    trailingRetracement: "",
    trailingRetracementUnit: "percent",
    trailingActivationEnabled: false,
    trailingActivationPrice: "",
    ...overrides,
  };
}

function ctx(overrides: Partial<TicketProbeContext> = {}): TicketProbeContext {
  return {
    market: btcMarket(),
    leverage: 10,
    marginMode: "cross",
    canUseTradingMode: true,
    maxSlippageBps: DEFAULT_MAX_SLIPPAGE_BPS,
    ...overrides,
  };
}

describe("PerpsOrderTicketRuntime 裁决 — 合法草稿", () => {
  it("合法 limit 草稿 → canSubmit，vars 坍缩为 limit intent", () => {
    const a = assess(draft(), ctx());
    expect(a.canSubmit).toBe(true);
    expect(a.codes).toEqual([]);
    expect(a.vars).toEqual({
      kind: "limit",
      market: expect.any(PerpMarket),
      side: "buy",
      size: "1",
      price: "50000",
      tif: "Gtc",
      reduceOnly: false,
    });
  });

  it("market + mid → market intent，滑点取设置值（默认 8% = 800bps），mid 透传", () => {
    const a = assess(draft({ tab: "market", price: "" }), ctx({ mid: "50000" }));
    expect(a.canSubmit).toBe(true);
    expect(a.vars).toMatchObject({ kind: "market", mid: "50000", slippageBps: 800 });
  });

  it.each([{ maxSlippageBps: 50 }, { maxSlippageBps: 300 }])(
    "用户滑点为 $maxSlippageBps bps → 普通市价跟随，独立 Stop Market 固定 10%",
    ({ maxSlippageBps }) => {
      const custom = ctx({ mid: "50000", mark: "50000", maxSlippageBps });
      const immediateMarket = assess(draft({ tab: "market", price: "" }), custom);
      expect(immediateMarket.vars).toMatchObject({ kind: "market", slippageBps: maxSlippageBps });

      const stopMarket = assess(
        draft({ tab: "stopMarket", price: "", triggerPrice: "60000" }),
        custom,
      );
      expect(stopMarket.vars).toMatchObject({ kind: "trigger", limitPrice: "66000" });
    },
  );

  it.each(["Gtc", "Ioc", "Alo"] as const)("Limit TIF %s 直接映射到写侧意图", (tif) => {
    const assessment = assess(draft({ tif }), ctx());
    expect(assessment.vars).toMatchObject({ kind: "limit", tif });
  });

  it("basis=value → size = 名义 ÷ 价（经 formatSize 对齐 lot）", () => {
    const a = assess(
      draft({ orderBasis: "value", sizeInput: "", valueInput: "100000", price: "50000" }),
      ctx(),
    );
    expect(a.vars).toMatchObject({ size: "2" });
  });

  it("basis=margin → size = 保证金 × 杠杆 ÷ 价", () => {
    const a = assess(
      draft({ orderBasis: "margin", sizeInput: "", marginInput: "10000", price: "50000" }),
      ctx({ leverage: 10 }),
    );
    expect(a.vars).toMatchObject({ size: "2" });
  });

  it("long limit + TP/SL → normalTpsl 子单按固定 10% 保护", () => {
    const a = assess(
      draft({
        price: "1700",
        sizeInput: "1",
        tpsl: {
          enabled: true,
          tpTriggerPrice: "2000",
          slTriggerPrice: "1600",
          tpGain: "100.00",
          slLoss: "100.00",
          amountUnit: "%",
          tpInputSource: "trigger",
          slInputSource: "trigger",
        },
      }),
      ctx(),
    );

    expect(a.canSubmit).toBe(true);
    expect(a.vars).toMatchObject({
      kind: "limit",
      attachedTpsl: [
        { kind: "tp", triggerPrice: "2000", limitPrice: "1800", isMarket: true },
        { kind: "sl", triggerPrice: "1600", limitPrice: "1440", isMarket: true },
      ],
    });
  });

  it("第二组 long wire 样例仍按固定 10% 保护", () => {
    const assessment = assess(
      draft({
        price: "1700",
        sizeInput: "1",
        tpsl: {
          enabled: true,
          tpTriggerPrice: "2100",
          slTriggerPrice: "1550",
          tpGain: "100.00",
          slLoss: "100.00",
          amountUnit: "%",
          tpInputSource: "trigger",
          slInputSource: "trigger",
        },
      }),
      ctx(),
    );

    expect(assessment.vars).toMatchObject({
      attachedTpsl: [
        { kind: "tp", triggerPrice: "2100", limitPrice: "1890" },
        { kind: "sl", triggerPrice: "1550", limitPrice: "1395" },
      ],
    });
  });

  it("编辑 $ 金额 → 提交时按实际 side 坍缩触发价（BigNumber）", () => {
    const a = assess(
      draft({
        side: "sell",
        tpsl: {
          enabled: true,
          tpTriggerPrice: "49900",
          slTriggerPrice: "50100",
          tpGain: "100",
          slLoss: "100",
          amountUnit: "$",
          tpInputSource: "amount",
          slInputSource: "amount",
        },
      }),
      ctx(),
    );

    expect(a.canSubmit).toBe(true);
    expect(a.vars).toMatchObject({
      kind: "limit",
      attachedTpsl: [
        { kind: "tp", triggerPrice: "49900", limitPrice: "54890" },
        { kind: "sl", triggerPrice: "50100", limitPrice: "55110" },
      ],
    });
  });

  it("market + TP only → 固定 10% 不跟随用户滑点设置", () => {
    const a = assess(
      draft({
        tab: "market",
        price: "",
        tpsl: {
          enabled: true,
          tpTriggerPrice: "55000",
          slTriggerPrice: "",
          tpGain: "100.00",
          slLoss: "",
          amountUnit: "%",
          tpInputSource: "trigger",
          slInputSource: "trigger",
        },
      }),
      ctx({ mid: "50000", maxSlippageBps: 500 }),
    );

    expect(a.canSubmit).toBe(true);
    expect(a.vars).toMatchObject({
      kind: "market",
      slippageBps: 500,
      attachedTpsl: [{ kind: "tp", triggerPrice: "55000", limitPrice: "49500" }],
    });
  });

  // 方向锁（ADR-0134 决策 1 / SIGLA-744）：BTC szDecimals=3，5 sig figs 让价格网格是整数，
  // 5xxxx.456 落在两个合法 tick 之间。改造前两向都无条件 FLOOR，卖出腿因此少收。
  // （主单**限价**本身进不来非法值——`invalidPrice` blocker 先拦，见本文件「不可提交原因」；
  //  非法价真正会到达规整门的是保护价 / 触发价 / 拖线改单这些派生或裸输入路径。）
  //
  // 🔑 依附 TP/SL 的触发价与保护限价按**退出方向**规整——与父单方向**相反**。
  it("依附 TP/SL：父单 buy ⇒ 子单退出方向为 sell，触发价与保护限价都向上取", () => {
    const a = assess(
      draft({
        side: "buy",
        price: "50000",
        tpsl: {
          enabled: true,
          tpTriggerPrice: "55123.456",
          slTriggerPrice: "",
          tpGain: "100",
          slLoss: "",
          amountUnit: "%",
          tpInputSource: "trigger",
          slInputSource: "trigger",
        },
      }),
      ctx(),
    );

    expect(a.canSubmit).toBe(true);
    // 触发价 55123.456 → sell ceil → 55124；保护限价 55124×0.90 = 49611.6 → sell ceil → 49612
    expect(a.vars).toMatchObject({
      kind: "limit",
      side: "buy",
      attachedTpsl: [{ kind: "tp", triggerPrice: "55124", limitPrice: "49612" }],
    });
  });

  it("依附 TP/SL：父单 sell ⇒ 子单退出方向为 buy，触发价与保护限价都向下取", () => {
    const a = assess(
      draft({
        side: "sell",
        price: "50000",
        tpsl: {
          enabled: true,
          tpTriggerPrice: "45123.456",
          slTriggerPrice: "",
          tpGain: "100",
          slLoss: "",
          amountUnit: "%",
          tpInputSource: "trigger",
          slInputSource: "trigger",
        },
      }),
      ctx(),
    );

    expect(a.canSubmit).toBe(true);
    // 触发价 45123.456 → buy floor → 45123；保护限价 45123×1.10 = 49635.3 → buy floor → 49635
    expect(a.vars).toMatchObject({
      kind: "limit",
      side: "sell",
      attachedTpsl: [{ kind: "tp", triggerPrice: "45123", limitPrice: "49635" }],
    });
  });

  // 官方 normalTpsl wire 对拍（SIGLA-1143 / SIGLA-1098，2026-10-08 testnet SOL）：
  // Buy 父单子单 ×0.90（oid 62117117187/88），Sell 父单子单 ×1.10（oid 62117451271/72）。
  // SOL szDecimals=2 ⇒ 价格最多 4 位小数且 5 sig figs，覆盖 tick 截断。
  const solMarket = new PerpMarket({
    coin: "SOL",
    assetIndex: 5,
    szDecimals: 2,
    maxLeverage: 20,
    onlyIsolated: false,
    isDelisted: false,
  });
  const solTpsl = (tpTriggerPrice: string, slTriggerPrice: string): OrderDraft["tpsl"] => ({
    enabled: true,
    tpTriggerPrice,
    slTriggerPrice,
    tpGain: "100.00",
    slLoss: "100.00",
    amountUnit: "%",
    tpInputSource: "trigger",
    slInputSource: "trigger",
  });

  it("官方 wire：Buy 父单 normalTpsl 两腿 ×0.90（SL 93.8→84.42 / TP 108.61→97.749）", () => {
    const a = assess(
      draft({ side: "buy", price: "100", sizeInput: "0.1", tpsl: solTpsl("108.61", "93.8") }),
      ctx({ market: solMarket, maxSlippageBps: 300 }),
    );
    expect(a.vars).toMatchObject({
      attachedTpsl: [
        { kind: "tp", triggerPrice: "108.61", limitPrice: "97.749", isMarket: true },
        { kind: "sl", triggerPrice: "93.8", limitPrice: "84.42", isMarket: true },
      ],
    });
  });

  it("官方 wire：Sell 父单 normalTpsl 两腿 ×1.10，buy 向下截 tick（SL 140.21→154.23 / TP 120.18→132.19）", () => {
    const a = assess(
      draft({ side: "sell", price: "130", sizeInput: "0.1", tpsl: solTpsl("120.18", "140.21") }),
      ctx({ market: solMarket, maxSlippageBps: 300 }),
    );
    // 140.21×1.1 = 154.231 → 154.23；120.18×1.1 = 132.198 → 132.19（5 sig figs，buy floor）
    expect(a.vars).toMatchObject({
      attachedTpsl: [
        { kind: "tp", triggerPrice: "120.18", limitPrice: "132.19", isMarket: true },
        { kind: "sl", triggerPrice: "140.21", limitPrice: "154.23", isMarket: true },
      ],
    });
  });

  it("TP/SL 关闭时即使保留旧输入，也不附带子单", () => {
    const a = assess(
      draft({
        tpsl: {
          enabled: false,
          tpTriggerPrice: "55000",
          slTriggerPrice: "45000",
          tpGain: "100",
          slLoss: "100",
          amountUnit: "%",
          tpInputSource: "trigger",
          slInputSource: "trigger",
        },
      }),
      ctx(),
    );
    expect(a.vars).not.toHaveProperty("attachedTpsl");
  });
});

describe("PerpsOrderTicketRuntime 裁决 — 不可提交原因", () => {
  const directionalCapacity = new TradeCapacity({
    tradingMode: { marginMode: "cross", leverage: 10 },
    coin: "BTC",
    availableToTrade: ["1000", "1500"],
    maxTradeSzs: ["2", "3"],
    markPx: "50000",
  });

  it.each(["Gtc", "Ioc", "Alo"] as const)(
    "Limit %s resolved size 超过当前方向 Max → insufficientMargin hard blocker",
    (tif) => {
      const assessment = assess(
        draft({ tif, sizeInput: "2.001" }),
        ctx({
          capacity: directionalCapacity,
          bbo: { bid: undefined, ask: new BigNumber("50001") },
        }),
      );

      expect(assessment.button).toBe("attemptable");
      expect(assessment.canSubmit).toBe(false);
      expect(assessment.codes).toContain("insufficientMargin");
      expect(assessment.vars).toBeNull();
    },
  );

  it.each([
    { side: "buy", sizeInput: "2.001" },
    { side: "sell", sizeInput: "3.001" },
  ] as const)("$side 独立使用该方向 Max", ({ side, sizeInput }) => {
    const assessment = assess(draft({ side, sizeInput }), ctx({ capacity: directionalCapacity }));

    expect(assessment.codes).toContain("insufficientMargin");
  });

  it.each([
    {
      name: "size",
      patch: { orderBasis: "size", sizeInput: "2.001" },
    },
    {
      name: "value",
      patch: { orderBasis: "value", sizeInput: "", valueInput: "100050" },
    },
    {
      name: "margin",
      patch: { orderBasis: "margin", sizeInput: "", marginInput: "10005" },
    },
  ] as const)("$name basis 都以 resolved base size 判定超量", ({ patch }) => {
    const assessment = assess(draft(patch), ctx({ capacity: directionalCapacity, leverage: 10 }));

    expect(assessment.codes).toContain("insufficientMargin");
  });

  it.each([
    { side: "buy", price: "25000", max: "4", over: "4.001" },
    { side: "sell", price: "100000", max: "1.5", over: "1.501" },
  ] as const)(
    "$side 被动限价沿用 maxSizeFor 换算，== Max 放行，> Max 才拦截",
    ({ side, price, max, over }) => {
      const passiveContext = ctx({ capacity: directionalCapacity });
      const equal = assess(draft({ side, price, sizeInput: max }), passiveContext);
      const exceeded = assess(draft({ side, price, sizeInput: over }), passiveContext);

      expect(equal.canSubmit).toBe(true);
      expect(equal.codes).not.toContain("insufficientMargin");
      expect(exceeded.codes).toContain("insufficientMargin");
    },
  );

  it.each([
    { side: "buy", max: "2", over: "2.001" },
    { side: "sell", max: "3", over: "3.001" },
  ] as const)("Market $side：resolved size == Max 放行，> Max 才拦截", ({ side, max, over }) => {
    const marketContext = ctx({ capacity: directionalCapacity, mid: "50000" });
    const equal = assess(draft({ tab: "market", side, price: "", sizeInput: max }), marketContext);
    const exceeded = assess(
      draft({ tab: "market", side, price: "", sizeInput: over }),
      marketContext,
    );

    expect(equal.canSubmit).toBe(true);
    expect(equal.codes).not.toContain("insufficientMargin");
    expect(exceeded.button).toBe("attemptable");
    expect(exceeded.canSubmit).toBe(false);
    expect(exceeded.codes).toContain("insufficientMargin");
    expect(exceeded.vars).toBeNull();
  });

  describe("超量原因：保证金不足 vs 超当前杠杆档位上限（SIGLA-724）", () => {
    // 2026-09-16 testnet 实测：ETH isolated 20x，服务端 maxTradeSzs 被 tier 封在 $20,000 ÷ mark = 8.3591，
    // 而 可用额 × 杠杆 ÷ mark ≈ 10.0709。
    const tierCappedCapacity = new TradeCapacity({
      tradingMode: { marginMode: "isolated", leverage: 20 },
      coin: "BTC",
      availableToTrade: ["1204.784133", "1204.784133"],
      maxTradeSzs: ["8.3591", "8.3591"],
      markPx: "2392.6",
    });
    const marketContext = ctx({ capacity: tierCappedCapacity, mid: "2392.6", leverage: 20 });
    const assessMarket = (sizeInput: string) =>
      assess(draft({ tab: "market", price: "", sizeInput }), marketContext);

    it("≤ 服务端上限 → 可提交", () => {
      // 夹具市场 szDecimals=3，8.3591 按 lot 取 8.359
      expect(assessMarket("8.359").canSubmit).toBe(true);
    });

    it("> 服务端上限但 ≤ 杠杆上限 → exceedsMaxPosition，不报保证金不足", () => {
      const assessment = assessMarket("10");

      expect(assessment.button).toBe("attemptable");
      expect(assessment.canSubmit).toBe(false);
      expect(assessment.codes).toContain("exceedsMaxPosition");
      expect(assessment.codes).not.toContain("insufficientMargin");
      expect(assessment.reason).toEqual({
        code: "exceedsMaxPosition",
        field: "size",
        remedy: "adjustLeverage",
      });
    });

    it("> 杠杆上限 → insufficientMargin，不报超档位", () => {
      const assessment = assessMarket("10.1");

      expect(assessment.codes).toContain("insufficientMargin");
      expect(assessment.codes).not.toContain("exceedsMaxPosition");
    });
  });

  it("capacity 缺失不伪装成余额不足，Market reduce-only 继续走既有超量语义", () => {
    const missingCapacity = assess(
      draft({ tab: "market", price: "", sizeInput: "99" }),
      ctx({ mid: "50000" }),
    );
    const reduceOnly = assess(
      draft({ tab: "market", price: "", reduceOnly: true, sizeInput: "99" }),
      ctx({ capacity: directionalCapacity, mid: "50000" }),
    );

    expect(missingCapacity.codes).not.toContain("insufficientMargin");
    expect(reduceOnly.codes).not.toContain("insufficientMargin");
    expect(reduceOnly.codes).toContain("reduceOnlyTooLarge");
  });

  it("字段精度与 ALO crossing 比余额不足优先", () => {
    const invalidLot = assess(
      draft({ sizeInput: "2.0001" }),
      ctx({ capacity: directionalCapacity }),
    );
    const crossingAlo = assess(
      draft({ tif: "Alo", price: "50001", sizeInput: "2.001" }),
      ctx({
        capacity: directionalCapacity,
        bbo: { bid: undefined, ask: new BigNumber("50001") },
      }),
    );

    expect(invalidLot.codes[0]).toBe("invalidSizeLot");
    expect(invalidLot.codes).not.toContain("insufficientMargin");
    expect(crossingAlo.codes[0]).toBe("postOnlyCrossesAsk");
    expect(crossingAlo.codes).toContain("insufficientMargin");
  });

  it("Limit 价格或当前数量为空时允许尝试，但仍不产生写侧意图", () => {
    const missingPrice = assess(draft({ price: "" }), ctx());
    const missingSize = assess(draft({ sizeInput: "" }), ctx());
    const bothMissing = assess(draft({ price: "", sizeInput: "" }), ctx());

    for (const assessment of [missingPrice, missingSize, bothMissing]) {
      expect(assessment.button).toBe("attemptable");
      expect(assessment.canSubmit).toBe(false);
      expect(assessment.vars).toBeNull();
    }
    // 空必填尝试前不亮，尝试后落 price 格；预估随之进入空态。
    expect(missingPrice.feedback.get("price")).toEqual({ code: "missingPrice", field: "price" });
    expect(missingPrice.previewable).toBe(false);
  });

  it("非空非法 tick/lot 与 ALO 穿价同样可尝试（只有行情未就绪 / tab 不支持置灰，Addendum B3）", () => {
    expect(assess(draft({ price: "50000.1" }), ctx()).button).toBe("attemptable");
    expect(assess(draft({ sizeInput: "0.0001" }), ctx()).button).toBe("attemptable");
    expect(
      assess(
        draft({ price: "50001", tif: "Alo" }),
        ctx({ bbo: { bid: undefined, ask: new BigNumber("50001") } }),
      ).button,
    ).toBe("attemptable");
  });

  it.each([
    {
      side: "buy",
      price: "50001",
      bbo: { bid: undefined, ask: new BigNumber("50001") },
      expectedBlocker: "postOnlyCrossesAsk",
    },
    {
      side: "sell",
      price: "49999",
      bbo: { bid: new BigNumber("49999"), ask: undefined },
      expectedBlocker: "postOnlyCrossesBid",
    },
  ] as const)(
    "ALO $side 价格触及对手盘 → 确认前禁止提交",
    ({ side, price, bbo, expectedBlocker }) => {
      const assessment = assess(draft({ side, price, tif: "Alo" }), ctx({ bbo }));

      expect(assessment.canSubmit).toBe(false);
      expect(assessment.codes).toContain(expectedBlocker);
      expect(assessment.vars).toBeNull();
    },
  );

  it.each([
    {
      side: "buy",
      price: "50002",
      bbo: { bid: undefined, ask: new BigNumber("50001") },
      expectedBlocker: "postOnlyCrossesAsk",
    },
    {
      side: "sell",
      price: "49998",
      bbo: { bid: new BigNumber("49999"), ask: undefined },
      expectedBlocker: "postOnlyCrossesBid",
    },
  ] as const)(
    "ALO $side 价格穿过对手盘 → 确认前禁止提交",
    ({ side, price, bbo, expectedBlocker }) => {
      const assessment = assess(draft({ side, price, tif: "Alo" }), ctx({ bbo }));

      expect(assessment.codes).toContain(expectedBlocker);
    },
  );

  it.each([
    {
      side: "buy",
      price: "50000",
      bbo: { bid: undefined, ask: new BigNumber("50001") },
    },
    {
      side: "sell",
      price: "50000",
      bbo: { bid: new BigNumber("49999"), ask: undefined },
    },
  ] as const)("ALO $side 价格停留在盘口外 → 允许继续确认", ({ side, price, bbo }) => {
    const assessment = assess(draft({ side, price, tif: "Alo" }), ctx({ bbo }));

    expect(assessment.canSubmit).toBe(true);
    expect(assessment.codes).not.toContain("postOnlyCrossesAsk");
    expect(assessment.codes).not.toContain("postOnlyCrossesBid");
  });

  it("非 ALO 或对手盘暂缺 → 不做本地穿价预判", () => {
    expect(
      assess(
        draft({ side: "buy", price: "50002", tif: "Gtc" }),
        ctx({ bbo: { bid: undefined, ask: new BigNumber("50001") } }),
      ).canSubmit,
    ).toBe(true);
    expect(assess(draft({ tif: "Alo" }), ctx()).canSubmit).toBe(true);
  });

  it.each([
    {
      chase: {
        activeCount: 5,
        hasActiveFor: () => false,
        boundaryFor: () => ({ boundaryPrice: null, distanceExceeded: false, valid: true }),
      },
      blocker: "chaseActiveLimit",
    },
    {
      chase: {
        activeCount: 1,
        hasActiveFor: () => true,
        boundaryFor: () => ({ boundaryPrice: null, distanceExceeded: false, valid: true }),
      },
      blocker: "chaseDuplicateSide",
    },
    {
      chase: {
        activeCount: 0,
        hasActiveFor: () => false,
        boundaryFor: () => ({ boundaryPrice: "51000", distanceExceeded: true, valid: true }),
      },
      blocker: "chaseDistanceExceeded",
    },
    {
      chase: {
        activeCount: 0,
        hasActiveFor: () => false,
        boundaryFor: () => ({ boundaryPrice: null, distanceExceeded: false, valid: false }),
      },
      blocker: "invalidChaseDistance",
    },
  ] as const)("Chase 守卫产出 $blocker", ({ chase, blocker }) => {
    const assessment = assess(
      draft({ tab: "chase", price: "", sizeInput: "0.001" }),
      ctx({ chase }),
    );

    expect(assessment.codes).toContain(blocker);
    expect(assessment.canSubmit).toBe(false);
    expect(assessment.vars).toBeNull();
  });

  describe("Chase 保证金预拦（SIGLA-1122）", () => {
    // 与 Market 同一份 tier-capped 夹具：服务端 Max 8.3591，可用额 × 杠杆可开 ≈ 10.0709。
    const tierCappedCapacity = new TradeCapacity({
      tradingMode: { marginMode: "isolated", leverage: 20 },
      coin: "BTC",
      availableToTrade: ["1204.784133", "1204.784133"],
      maxTradeSzs: ["8.3591", "8.3591"],
      markPx: "2392.6",
    });
    const chaseContext = ctx({ capacity: tierCappedCapacity, leverage: 20 });
    const assessChase = (sizeInput: string) =>
      assess(draft({ tab: "chase", price: "", sizeInput }), chaseContext);

    it("≤ 服务端上限 → 可提交", () => {
      expect(assessChase("8.359").canSubmit).toBe(true);
    });

    it("> 服务端上限但 ≤ 杠杆上限 → exceedsMaxPosition，按钮 Not Enough Margin 之外的超档位原因", () => {
      const assessment = assessChase("10");

      expect(assessment.canSubmit).toBe(false);
      expect(assessment.codes).toContain("exceedsMaxPosition");
      expect(assessment.codes).not.toContain("insufficientMargin");
      expect(assessment.vars).toBeNull();
    });

    it("> 杠杆上限 → insufficientMargin（SIGLA-1122 AC：按钮 Not Enough Margin）", () => {
      const assessment = assessChase("10.1");

      expect(assessment.canSubmit).toBe(false);
      expect(assessment.codes).toContain("insufficientMargin");
      expect(assessment.codes).not.toContain("exceedsMaxPosition");
      expect(assessment.vars).toBeNull();
    });

    it.each([
      { side: "buy", sizeInput: "2.001" },
      { side: "sell", sizeInput: "3.001" },
    ] as const)("$side 独立使用该方向 Max", ({ side, sizeInput }) => {
      const assessment = assess(
        draft({ tab: "chase", price: "", side, sizeInput }),
        ctx({ capacity: directionalCapacity }),
      );

      expect(assessment.canSubmit).toBe(false);
      expect(assessment.codes).toContain("insufficientMargin");
      expect(assessment.vars).toBeNull();
    });

    it("reduce-only 不触发保证金判定", () => {
      const assessment = assess(
        draft({ tab: "chase", price: "", reduceOnly: true, sizeInput: "99" }),
        chaseContext,
      );

      expect(assessment.codes).not.toContain("insufficientMargin");
      expect(assessment.codes).not.toContain("exceedsMaxPosition");
    });

    it("capacity 未到不假阳性拦截", () => {
      const assessment = assess(draft({ tab: "chase", price: "", sizeInput: "99999" }), ctx());

      expect(assessment.codes).not.toContain("insufficientMargin");
      expect(assessment.codes).not.toContain("exceedsMaxPosition");
    });
  });

  describe("TWAP 最小名义额与保证金预拦（SIGLA-1131）", () => {
    const twap = (overrides: Partial<OrderDraft> = {}) =>
      draft({ tab: "twap", price: "", ...overrides });

    it("名义额 99.99（mid 49995 × 0.002）→ belowTwapMinNotional，点击才亮、仍可尝试", () => {
      const assessment = assess(twap({ sizeInput: "0.002" }), ctx({ mid: "49995" }));

      expect(assessment.canSubmit).toBe(false);
      expect(assessment.codes).toEqual(["belowTwapMinNotional"]);
      expect(assessment.button).toBe("attemptable");
      expect(assessment.vars).toBeNull();
    });

    it("名义额恰好 100 → 放行", () => {
      const assessment = assess(twap({ sizeInput: "0.002" }), ctx({ mid: "50000" }));

      expect(assessment.canSubmit).toBe(true);
      expect(assessment.codes).toEqual([]);
    });

    it("mid 缺失不判（不造假拦截）", () => {
      expect(assess(twap({ sizeInput: "0.001" }), ctx()).canSubmit).toBe(true);
    });

    it("Size 为空不报最小名义额（只报 missingSize）", () => {
      const assessment = assess(twap({ sizeInput: "" }), ctx({ mid: "50000" }));

      expect(assessment.codes).not.toContain("belowTwapMinNotional");
    });

    it("> 方向 Max 且 > 杠杆上限 → insufficientMargin（按钮 Not Enough Margin）", () => {
      const assessment = assess(
        twap({ sizeInput: "5000" }),
        ctx({ mid: "50000", capacity: directionalCapacity }),
      );

      expect(assessment.canSubmit).toBe(false);
      expect(assessment.codes).toContain("insufficientMargin");
    });

    it("> 服务端 Max 但 ≤ 杠杆上限 → exceedsMaxPosition", () => {
      const tierCapped = new TradeCapacity({
        tradingMode: { marginMode: "isolated", leverage: 20 },
        coin: "BTC",
        availableToTrade: ["1204.784133", "1204.784133"],
        maxTradeSzs: ["8.3591", "8.3591"],
        markPx: "2392.6",
      });
      const assessment = assess(
        twap({ sizeInput: "10" }),
        ctx({ mid: "2392.6", capacity: tierCapped, leverage: 20 }),
      );

      expect(assessment.codes).toContain("exceedsMaxPosition");
      expect(assessment.codes).not.toContain("insufficientMargin");
    });

    it("保证金足且名义额 ≥ 100 → 正常可提交（回归）", () => {
      const assessment = assess(
        twap({ sizeInput: "0.5" }),
        ctx({ mid: "50000", capacity: directionalCapacity }),
      );

      expect(assessment.canSubmit).toBe(true);
    });
  });

  it("chase 不要求价格并坍缩成客户端追价意图", () => {
    const assessment = assess(draft({ tab: "chase", price: "" }), ctx());

    expect(assessment.codes).not.toContain("invalidPrice");
    expect(assessment.canSubmit).toBe(true);
    expect(assessment.vars).toMatchObject({
      kind: "chase",
      side: "buy",
      size: "1",
      boundaryPrice: null,
    });
  });

  it("chase 把启动时折算的绝对边界写入 intent", () => {
    const assessment = assess(
      draft({ tab: "chase", price: "" }),
      ctx({
        chase: {
          activeCount: 0,
          hasActiveFor: () => false,
          boundaryFor: () => ({
            boundaryPrice: "52500",
            distanceExceeded: false,
            valid: true,
          }),
        },
      }),
    );

    expect(assessment.vars).toMatchObject({ kind: "chase", boundaryPrice: "52500" });
  });

  it("给 blocker 附带字段归属与预览门控元数据", () => {
    const assessment = assess(
      draft({ orderBasis: "size", sizeInput: "0.1234", price: "50000.1" }),
      ctx(),
    );

    expect(assessment.feedback.get("size")).toEqual({ code: "invalidSizeLot", field: "size" });
    expect(assessment.feedback.get("price")).toEqual({ code: "invalidPrice", field: "price" });
    expect(assessment.previewable).toBe(false);
  });

  it.each([
    ["chaseActiveLimit", "form"],
    ["chaseDuplicateSide", "form"],
    ["chaseDistanceExceeded", "chaseDistance"],
    ["invalidChaseDistance", "chaseDistance"],
  ] as const)("%s 归属 %s 区域", (code, field) => {
    const chase = {
      activeCount: code === "chaseActiveLimit" ? 5 : 0,
      hasActiveFor: () => code === "chaseDuplicateSide",
      boundaryFor: () => ({
        boundaryPrice: null,
        distanceExceeded: code === "chaseDistanceExceeded",
        valid: code !== "invalidChaseDistance",
      }),
    };
    const assessment = assess(
      draft({ tab: "chase", price: "", sizeInput: "0.001" }),
      // mid 让 footer 有估算锚点（SIGLA-1123），预览是否被挡才可观察。
      ctx({ chase, mid: "50000" }),
    );

    const surfaced = field === "form" ? assessment.formFeedback : [...assessment.feedback.values()];
    expect(surfaced).toContainEqual({ code, field });
    expect(assessment.previewable).toBe(true);
  });

  it("scale 已转正：空区间 / 缺子单数 → invalidScaleRange + invalidScaleOrders（非 unsupportedTab）", () => {
    const a = assess(draft({ tab: "scale" }), ctx());
    expect(a.codes).not.toContain("unsupportedTab");
    expect(a.codes).toContain("invalidScaleRange");
    expect(a.codes).toContain("invalidScaleOrders");
    expect(a.vars).toBeNull();
  });

  it.each(["0", "", "-1", "not-a-number"])(
    "scale Size Skew=%s 无法生成 ladder → 归属 Size Skew 字段并禁止提交",
    (scaleSizeSkew) => {
      const assessment = assess(
        draft({
          tab: "scale",
          scaleStartPrice: "50000",
          scaleEndPrice: "49000",
          scaleTotalOrders: "5",
          scaleSizeSkew,
        }),
        ctx(),
      );

      expect(assessment).toMatchObject({ canSubmit: false, vars: null, previewable: false });
      expect(assessment.codes).toEqual(["invalidScaleSizeSkew"]);
      expect(assessment.feedback.get("scaleSizeSkew")).toEqual({
        code: "invalidScaleSizeSkew",
        field: "scaleSizeSkew",
      });
    },
  );

  it.each(["0", "-1", "1800.01"])(
    "scale start=%s 非正或超 tick 精度 → invalidScaleRange",
    (scaleStartPrice) => {
      const assessment = assess(
        draft({
          tab: "scale",
          scaleStartPrice,
          scaleEndPrice: "49000",
          scaleTotalOrders: "5",
          scaleSizeSkew: "1",
        }),
        ctx(),
      );

      expect(assessment.codes).toContain("invalidScaleRange");
      expect(assessment.canSubmit).toBe(false);
      expect(assessment.vars).toBeNull();
    },
  );

  it("scale 总量为 0 时 ladder 与草稿评估同步无效", () => {
    const assessment = assess(
      draft({
        tab: "scale",
        sizeInput: "0",
        scaleStartPrice: "50000",
        scaleEndPrice: "49000",
        scaleTotalOrders: "5",
        scaleSizeSkew: "1",
      }),
      ctx(),
    );

    expect(assessment.codes).toContain("missingSize");
    expect(assessment.canSubmit).toBe(false);
    expect(assessment.vars).toBeNull();
  });

  it("合法 scale 草稿 → canSubmit，vars 坍缩为 scale intent（携原始区间参数）", () => {
    const a = assess(
      draft({
        tab: "scale",
        scaleStartPrice: "50000",
        scaleEndPrice: "49000",
        scaleTotalOrders: "5",
        scaleSizeSkew: "1",
      }),
      ctx(),
    );
    expect(a.canSubmit).toBe(true);
    expect(a.vars).toMatchObject({
      kind: "scale",
      side: "buy",
      size: "1",
      totalOrders: "5",
      startPrice: "50000",
      endPrice: "49000",
      sizeSkew: "1",
      tif: "Gtc",
    });
  });

  it("合法同价 scale 草稿 → 不产生 invalidScaleRange 且可提交", () => {
    const assessment = assess(
      draft({
        tab: "scale",
        sizeInput: "0.05",
        scaleStartPrice: "1800",
        scaleEndPrice: "1800",
        scaleTotalOrders: "5",
        scaleSizeSkew: "2",
      }),
      ctx(),
    );

    expect(assessment.codes).not.toContain("invalidScaleRange");
    expect(assessment.canSubmit).toBe(true);
    expect(assessment.vars).toMatchObject({
      kind: "scale",
      size: "0.05",
      totalOrders: "5",
      startPrice: "1800",
      endPrice: "1800",
      sizeSkew: "2",
    });
  });

  it.each(["buy", "sell"] as const)(
    "Scale %s 任一真实子单名义价值 < $10 → belowScaleMinNotional 并禁止提交",
    (side) => {
      const assessment = assess(
        draft({
          side,
          tab: "scale",
          sizeInput: "0.003",
          scaleStartPrice: "9000",
          scaleEndPrice: "12000",
          scaleTotalOrders: "2",
          scaleSizeSkew: "2",
        }),
        ctx(),
      );

      expect(assessment).toMatchObject({ canSubmit: false, vars: null, previewable: true });
      expect(assessment.codes).toEqual(["belowScaleMinNotional"]);
      expect(assessment.formFeedback).toEqual([{ code: "belowScaleMinNotional", field: "form" }]);
    },
  );

  it("Scale 最小真实子单名义价值恰好 $10 → 允许提交", () => {
    const assessment = assess(
      draft({
        tab: "scale",
        sizeInput: "0.003",
        scaleStartPrice: "10000",
        scaleEndPrice: "12000",
        scaleTotalOrders: "2",
        scaleSizeSkew: "2",
      }),
      ctx(),
    );

    expect(assessment.canSubmit).toBe(true);
    expect(assessment.codes).not.toContain("belowScaleMinNotional");
  });

  it.each([
    ["size", { sizeInput: "" }],
    ["value", { sizeInput: "", valueInput: "" }],
    ["margin", { sizeInput: "", marginInput: "" }],
  ] as const)(
    "%s basis 源输入为空且启用 TP/SL → missingSize 且不误报 size-too-small",
    (orderBasis, input) => {
      const assessment = assess(
        draft({
          orderBasis,
          ...input,
          tpsl: { ...draft().tpsl, enabled: true },
        }),
        ctx(),
      );

      expect(assessment.codes).toContain("missingSize");
      expect(assessment.codes).not.toContain("attachedTpslSizeTooSmall");
      expect(assessment.codes).toContain("missingAttachedTpsl");
      expect(assessment.vars).toBeNull();
    },
  );

  it("数量源为空但已编辑非法 TP 腿 → 保留 invalidAttachedTp", () => {
    const assessment = assess(
      draft({
        sizeInput: "",
        tpsl: {
          ...draft().tpsl,
          enabled: true,
          tpTriggerPrice: "45000",
          tpGain: "-100",
        },
      }),
      ctx(),
    );

    expect(assessment.codes).toContain("missingSize");
    expect(assessment.codes).not.toContain("attachedTpslSizeTooSmall");
    // 非法腿坍缩不出子单，但按腿报错：TP 腿仍有原因，不被「没填」遮住。
    expect(assessment.feedback.get("attachedTp")?.code).toBe("invalidAttachedTp");
  });

  it("手填 size 不对齐 lot（szDecimals=3）→ invalidSizeLot", () => {
    const a = assess(draft({ sizeInput: "0.0001" }), ctx());
    expect(a.codes).toContain("invalidSizeLot");
  });

  it("limit 缺价 → missingPrice；非空价不对齐 tick → invalidPrice", () => {
    expect(assess(draft({ price: "" }), ctx()).codes).toContain("missingPrice");
    // 6 位有效数字超 HL 5-sig-fig 规则
    expect(assess(draft({ price: "50000.1" }), ctx()).codes).toContain("invalidPrice");
  });

  it("stopLimit 触发价缺失 → missingTrigger（已转正，不再 unsupportedTab）", () => {
    const a = assess(draft({ tab: "stopLimit", triggerPrice: "" }), ctx());
    expect(a.codes).toContain("missingTrigger");
    expect(a.codes).not.toContain("invalidTrigger");
    expect(a.codes).not.toContain("unsupportedTab");
  });

  it("stopLimit 触发价非空但超 tick（6 位有效数字超 5-sig-fig 规则）→ invalidTrigger", () => {
    const a = assess(draft({ tab: "stopLimit", triggerPrice: "50000.1" }), ctx());
    expect(a.codes).toContain("invalidTrigger");
    expect(a.codes).not.toContain("missingTrigger");
  });

  it("market 缺 mid → missingMid", () => {
    const a = assess(draft({ tab: "market", price: "" }), ctx());
    expect(a.codes).toContain("missingMid");
    expect(a.vars).toBeNull();
  });

  it("TP/SL 勾选但没有任何腿 → missingAttachedTpsl", () => {
    const a = assess(draft({ tpsl: { ...draft().tpsl, enabled: true } }), ctx());
    expect(a.canSubmit).toBe(false);
    expect(a.codes).toContain("missingAttachedTpsl");
  });

  it("TP/SL 触发方向相反 → 按腿报 invalidAttachedTp，不退化成裸父单", () => {
    const a = assess(
      draft({
        tpsl: {
          ...draft().tpsl,
          enabled: true,
          tpTriggerPrice: "45000",
          tpGain: "-100",
        },
      }),
      ctx(),
    );
    expect(a.canSubmit).toBe(false);
    expect(a.reason?.field).toBe("attachedTp");
    expect(a.vars).toBeNull();
  });

  describe("随单 TP/SL 按腿出错（SIGLA-1147）", () => {
    const withLegs = (
      side: "buy" | "sell",
      tp: string,
      sl: string,
      extra: Partial<OrderDraft> = {},
    ) =>
      assess(
        draft({
          side,
          tpsl: { ...draft().tpsl, enabled: true, tpTriggerPrice: tp, slTriggerPrice: sl },
          ...extra,
        }),
        ctx(),
      );
    const requirementOf = (a: ReturnType<typeof assess>, field: "attachedTp" | "attachedSl") =>
      a.feedback.get(field)?.params?.["requirement"];

    it.each([
      // side, tp, sl, tp 错?, sl 错?, tp requirement, sl requirement（入场 50000）
      ["buy", "49000", "49500", true, false, "tpBuyAboveEntry", undefined],
      ["buy", "51000", "50500", false, true, undefined, "slBuyBelowEntry"],
      ["buy", "49000", "50500", true, true, "tpBuyAboveEntry", "slBuyBelowEntry"],
      ["sell", "51000", "50500", true, false, "tpSellBelowEntry", undefined],
      ["sell", "49000", "49500", false, true, undefined, "slSellAboveEntry"],
      ["sell", "51000", "49500", true, true, "tpSellBelowEntry", "slSellAboveEntry"],
    ] as const)(
      "%s TP %s SL %s → tp 错 %s / sl 错 %s",
      (side, tp, sl, tpBad, slBad, tpReq, slReq) => {
        const a = withLegs(side, tp, sl);
        expect(a.canSubmit).toBe(false);
        expect(a.feedback.has("attachedTp")).toBe(tpBad);
        expect(a.feedback.has("attachedSl")).toBe(slBad);
        expect(a.feedback.has("attachedTpsl")).toBe(false);
        expect(requirementOf(a, "attachedTp")).toBe(tpReq);
        expect(requirementOf(a, "attachedSl")).toBe(slReq);
      },
    );

    it("合法 TP + SL → 无提示可提交（回归）", () => {
      const a = withLegs("buy", "51000", "49500");
      expect(a.canSubmit).toBe(true);
      expect(a.feedback.size).toBe(0);
    });

    it("Market 父单以 mid 为入场参照", () => {
      const a = assess(
        draft({
          tab: "market",
          tpsl: { ...draft().tpsl, enabled: true, tpTriggerPrice: "49000" },
        }),
        ctx({ mid: "50000" }),
      );
      expect(requirementOf(a, "attachedTp")).toBe("tpBuyAboveEntry");
    });

    it.each(["%", "$"] as const)("Gain = 0（%s）→ TP 腿方向错", (unit) => {
      const a = assess(
        draft({
          tpsl: {
            ...draft().tpsl,
            enabled: true,
            amountUnit: unit,
            tpInputSource: "amount",
            tpGain: "0",
          },
        }),
        ctx(),
      );
      expect(requirementOf(a, "attachedTp")).toBe("tpBuyAboveEntry");
      expect(a.feedback.has("attachedSl")).toBe(false);
    });

    it("Loss = 0 → SL 腿方向错", () => {
      const a = assess(
        draft({
          tpsl: { ...draft().tpsl, enabled: true, slInputSource: "amount", slLoss: "0" },
        }),
        ctx(),
      );
      expect(requirementOf(a, "attachedSl")).toBe("slBuyBelowEntry");
      expect(a.feedback.has("attachedTp")).toBe(false);
    });

    it("非正值触发价 → 该腿无方向要求的泛化非法", () => {
      const a = withLegs("buy", "0", "");
      expect(a.feedback.get("attachedTp")?.code).toBe("invalidAttachedTp");
      expect(requirementOf(a, "attachedTp")).toBeUndefined();
    });
  });

  it("TP/SL 与 reduceOnly 冲突 → attachedTpslReduceOnly", () => {
    const a = assess(
      draft({
        reduceOnly: true,
        tpsl: {
          ...draft().tpsl,
          enabled: true,
          tpTriggerPrice: "55000",
          tpGain: "100",
        },
      }),
      ctx(),
    );
    expect(a.canSubmit).toBe(false);
    expect(a.codes).toContain("attachedTpslReduceOnly");
  });

  it.each([
    ["size", { sizeInput: "0.0001" }],
    ["value", { sizeInput: "", valueInput: "1" }],
    ["margin", { sizeInput: "", marginInput: "1" }],
  ] as const)(
    "%s basis 显式正数规整后 size 为 0 → attachedTpslSizeTooSmall，不发送裸单",
    (orderBasis, input) => {
      const assessment = assess(
        draft({
          orderBasis,
          ...input,
          tpsl: {
            ...draft().tpsl,
            enabled: true,
            tpTriggerPrice: "55000",
            tpGain: "100",
          },
        }),
        ctx(),
      );

      expect(assessment.canSubmit).toBe(false);
      expect(assessment.codes).toContain("attachedTpslSizeTooSmall");
      expect(assessment.vars).toBeNull();
    },
  );

  it("TWAP 不携带 attached TP/SL → attachedTpslUnsupportedTab", () => {
    const a = assess(
      draft({
        tab: "twap",
        tpsl: {
          ...draft().tpsl,
          enabled: true,
          tpTriggerPrice: "55000",
          tpGain: "100",
        },
      }),
      ctx(),
    );
    expect(a.canSubmit).toBe(false);
    expect(a.codes).toContain("attachedTpslUnsupportedTab");
  });
});

describe("PerpsOrderTicketRuntime 裁决 — TWAP", () => {
  it("合法 twap（30 分钟）→ canSubmit，vars 为 twap intent，minutes 派生", () => {
    const a = assess(
      draft({ tab: "twap", twapRunningHours: "", twapRunningMinutes: "30", twapRandomize: true }),
      ctx(),
    );
    expect(a.canSubmit).toBe(true);
    expect(a.codes).toEqual([]);
    expect(a.vars).toEqual({
      kind: "twap",
      market: expect.any(PerpMarket),
      side: "buy",
      size: "1",
      minutes: 30,
      randomize: true,
      reduceOnly: false,
    });
  });

  it("时分相加得 minutes（1h30m → 90）", () => {
    const a = assess(
      draft({ tab: "twap", twapRunningHours: "1", twapRunningMinutes: "30" }),
      ctx(),
    );
    expect(a.vars).toMatchObject({ kind: "twap", minutes: 90 });
  });

  it("运行时长越界（4 分钟）→ invalidTwapDuration，vars 为 null", () => {
    const a = assess(draft({ tab: "twap", twapRunningHours: "", twapRunningMinutes: "4" }), ctx());
    expect(a.canSubmit).toBe(false);
    expect(a.codes).toContain("invalidTwapDuration");
    expect(a.vars).toBeNull();
  });

  it("twap 不需要价格（price 空也可提交）", () => {
    const a = assess(draft({ tab: "twap", price: "", twapRunningMinutes: "30" }), ctx());
    expect(a.canSubmit).toBe(true);
  });

  it.each([
    ["mark 上方", "51000", true],
    ["mark 下方", "49000", false],
  ] as const)("trigger 在%s时派生 above=%s", (_label, triggerPrice, above) => {
    const assessment = assess(
      draft({ tab: "twap", twapAdvancedEnabled: true, twapTriggerPrice: triggerPrice }),
      ctx({ mark: "50000" }),
    );

    expect(assessment.canSubmit).toBe(true);
    expect(assessment.vars).toMatchObject({
      kind: "twap",
      trigger: { price: triggerPrice, above },
    });
  });

  it.each([
    ["buy", "51000", "", "50000", true],
    ["buy", "49999", "", "50000", false],
    ["buy", "50000", "", "50000", true],
    ["sell", "", "49000", "50000", true],
    ["sell", "", "50001", "50000", false],
    ["sell", "", "50000", "50000", true],
  ] as const)(
    "%s 当前 side bound（max=%s min=%s mark=%s）可提交=%s",
    (side, maxPrice, minPrice, mark, canSubmit) => {
      const assessment = assess(
        draft({
          tab: "twap",
          side,
          twapAdvancedEnabled: true,
          twapMaxPrice: maxPrice,
          twapMinPrice: minPrice,
        }),
        ctx({ mark }),
      );

      expect(assessment.canSubmit).toBe(canSubmit);
      if (canSubmit) {
        expect(assessment.vars).toMatchObject({
          kind: "twap",
          priceBound: side === "buy" ? maxPrice : minPrice,
        });
      } else {
        expect(assessment.codes).toContain("invalidTwapPriceBound");
      }
    },
  );

  it("Buy 只评估 max，非法 min 不阻断也不进入 intent", () => {
    const assessment = assess(
      draft({
        tab: "twap",
        side: "buy",
        twapAdvancedEnabled: true,
        twapMaxPrice: "51000",
        twapMinPrice: "not-a-price",
      }),
      ctx({ mark: "50000" }),
    );

    expect(assessment.canSubmit).toBe(true);
    expect(assessment.vars).toMatchObject({ kind: "twap", priceBound: "51000" });
  });

  it("Sell 只评估 min，非法 max 不阻断也不进入 intent", () => {
    const assessment = assess(
      draft({
        tab: "twap",
        side: "sell",
        twapAdvancedEnabled: true,
        twapMaxPrice: "not-a-price",
        twapMinPrice: "49000",
      }),
      ctx({ mark: "50000" }),
    );

    expect(assessment.canSubmit).toBe(true);
    expect(assessment.vars).toMatchObject({ kind: "twap", priceBound: "49000" });
  });

  it.each([
    ["buy", "51000"],
    ["sell", "49000"],
  ] as const)("%s trigger 与 bound 相等时被协议拒绝", (side, price) => {
    const assessment = assess(
      draft({
        tab: "twap",
        side,
        twapAdvancedEnabled: true,
        twapTriggerPrice: price,
        twapMaxPrice: side === "buy" ? price : "",
        twapMinPrice: side === "sell" ? price : "",
      }),
      ctx({ mark: "50000" }),
    );
    expect(assessment.canSubmit).toBe(false);
    expect(assessment.codes).toContain("invalidTwapPriceBound");
  });

  it("Advanced 关闭时隔离隐藏价格并省略 intent advanced 字段", () => {
    const assessment = assess(
      draft({
        tab: "twap",
        twapAdvancedEnabled: false,
        twapTriggerPrice: "not-a-price",
        twapMaxPrice: "not-a-price",
      }),
      ctx(),
    );
    expect(assessment.canSubmit).toBe(true);
    expect(assessment.vars).not.toHaveProperty("trigger");
    expect(assessment.vars).not.toHaveProperty("priceBound");
  });

  it.each(["NaN", "0", "-1", "50000.01"])(
    "非法 trigger %s 不进入签名 intent",
    (twapTriggerPrice) => {
      const assessment = assess(
        draft({ tab: "twap", twapAdvancedEnabled: true, twapTriggerPrice }),
        ctx({ mark: "50000" }),
      );
      expect(assessment.canSubmit).toBe(false);
      expect(assessment.codes).toContain("invalidTwapTrigger");
      expect(assessment.vars).toBeNull();
    },
  );

  it("trigger 缺 mark 时不猜 above", () => {
    const assessment = assess(
      draft({ tab: "twap", twapAdvancedEnabled: true, twapTriggerPrice: "51000" }),
      ctx(),
    );
    expect(assessment.canSubmit).toBe(false);
    expect(assessment.codes).toContain("invalidTwapTrigger");
    expect(assessment.vars).toBeNull();
  });

  it.each([
    ["buy", "51000", "50000"],
    ["sell", "49000", "50000"],
  ] as const)("%s trigger 激活点已严格越过 bound 时阻断", (side, triggerPrice, bound) => {
    const assessment = assess(
      draft({
        tab: "twap",
        side,
        twapAdvancedEnabled: true,
        twapTriggerPrice: triggerPrice,
        twapMaxPrice: side === "buy" ? bound : "",
        twapMinPrice: side === "sell" ? bound : "",
      }),
      ctx({ mark: "50000" }),
    );
    expect(assessment.canSubmit).toBe(false);
    expect(assessment.codes).toContain("invalidTwapPriceBound");
  });
});

describe("PerpsOrderTicketRuntime 裁决 — 条件单（Stop Limit）", () => {
  it("合法 stopLimit buy（触发价 > mark）→ trigger intent，限价取用户价、与触发价独立", () => {
    const a = assess(
      draft({ tab: "stopLimit", side: "buy", triggerPrice: "51000", price: "50000" }),
      ctx({ mark: "49000" }),
    );
    expect(a.canSubmit).toBe(true);
    expect(a.codes).toEqual([]);
    expect(a.vars).toMatchObject({
      kind: "trigger",
      side: "buy",
      size: "1",
      triggerPrice: "51000",
      limitPrice: "50000",
      isMarket: false,
      tpsl: "sl",
      reduceOnly: false,
    });
  });

  it("reduceOnly 跟随勾选（默认关，可独立开新仓）", () => {
    const a = assess(
      draft({ tab: "stopLimit", side: "buy", triggerPrice: "51000", price: "50000" }),
      ctx({ mark: "49000" }),
    );
    expect(a.vars).toMatchObject({ kind: "trigger", reduceOnly: false });
  });

  it("错方向（stop buy 触发价 < mark）→ invalidTriggerDirection，vars 为 null", () => {
    const a = assess(
      draft({ tab: "stopLimit", side: "buy", triggerPrice: "48000", price: "50000" }),
      ctx({ mark: "49000" }),
    );
    expect(a.canSubmit).toBe(false);
    expect(a.codes).toContain("invalidTriggerDirection");
    expect(a.vars).toBeNull();
  });

  it.each([
    ["stopLimit", "buy", "48000", "50000", "stopBuyAboveMark"],
    ["stopMarket", "sell", "51000", "", "stopSellBelowMark"],
    ["takeLimit", "buy", "51000", "50000", "takeBuyBelowMark"],
    ["takeMarket", "sell", "48000", "", "takeSellAboveMark"],
  ] as const)("%s %s 错方向时发布结构化修正要求", (tab, side, triggerPrice, price, requirement) => {
    const assessment = assess(draft({ tab, side, triggerPrice, price }), ctx({ mark: "49000" }));

    expect(assessment.feedback.get("triggerPrice")).toEqual({
      code: "invalidTriggerDirection",
      field: "triggerPrice",
      params: { requirement },
    });
    expect(assessment.previewable).toBe(true);
  });

  it("mark 缺失 → degrade 不拦方向（交服务端）", () => {
    const a = assess(
      draft({ tab: "stopLimit", side: "buy", triggerPrice: "48000", price: "50000" }),
      ctx(),
    );
    expect(a.codes).not.toContain("invalidTriggerDirection");
    expect(a.canSubmit).toBe(true);
  });

  it("限价缺失 → missingPrice（限价类仍需用户限价）", () => {
    const a = assess(
      draft({ tab: "stopLimit", side: "buy", triggerPrice: "51000", price: "" }),
      ctx({ mark: "49000" }),
    );
    expect(a.codes).toContain("missingPrice");
  });

  it("stopMarket buy → 市价 trigger intent，保护限价 = triggerPx×1.10（基准触发价），无需用户限价", () => {
    const a = assess(
      draft({ tab: "stopMarket", side: "buy", triggerPrice: "51000", price: "" }),
      ctx({ mark: "49000" }),
    );
    expect(a.canSubmit).toBe(true);
    expect(a.vars).toMatchObject({
      kind: "trigger",
      isMarket: true,
      tpsl: "sl",
      triggerPrice: "51000",
      limitPrice: "56100", // 51000 × 1.10
    });
  });

  it("takeLimit buy（触发价 < mark，逆势）→ tp 限价 intent", () => {
    const a = assess(
      draft({ tab: "takeLimit", side: "buy", triggerPrice: "48000", price: "47000" }),
      ctx({ mark: "49000" }),
    );
    expect(a.canSubmit).toBe(true);
    expect(a.vars).toMatchObject({
      kind: "trigger",
      isMarket: false,
      tpsl: "tp",
      triggerPrice: "48000",
      limitPrice: "47000",
    });
  });

  it("takeMarket sell（触发价 > mark）→ tp 市价 intent，保护限价 = triggerPx×0.90", () => {
    const a = assess(
      draft({ tab: "takeMarket", side: "sell", triggerPrice: "51000", price: "" }),
      ctx({ mark: "49000" }),
    );
    expect(a.canSubmit).toBe(true);
    expect(a.vars).toMatchObject({
      kind: "trigger",
      isMarket: true,
      tpsl: "tp",
      limitPrice: "45900", // 51000 × 0.90
    });
  });

  it("take 方向逆势：takeLimit buy 触发价 > mark → invalidTriggerDirection（与 stop 相反）", () => {
    const a = assess(
      draft({ tab: "takeLimit", side: "buy", triggerPrice: "51000", price: "50000" }),
      ctx({ mark: "49000" }),
    );
    expect(a.codes).toContain("invalidTriggerDirection");
  });
});

describe("PerpsOrderTicketRuntime 裁决 — Scale 超量（SIGLA-1126）", () => {
  const capacity = new TradeCapacity({
    tradingMode: { marginMode: "cross", leverage: 10 },
    coin: "BTC",
    availableToTrade: ["1000", "1500"],
    maxTradeSzs: ["2", "3"],
    markPx: "50000",
  });
  const scale = (overrides: Partial<OrderDraft>) =>
    draft({
      tab: "scale",
      price: "",
      scaleTotalOrders: "2",
      scaleSizeSkew: "1",
      ...overrides,
    });

  // 参考价 = 阶梯加权均价：Buy 阶梯在 mark 下方（被动侧）Max = 2 × 50000/35000 = 2.857…
  it.each([
    {
      name: "Buy 阶梯在 mark 下方",
      side: "buy",
      start: "40000",
      end: "30000",
      max: "2.857",
      over: "2.858",
    },
    // Sell 阶梯在 mark 上方（被动侧）：3 × 50000/65000 = 2.307…
    {
      name: "Sell 阶梯在 mark 上方",
      side: "sell",
      start: "60000",
      end: "70000",
      max: "2.307",
      over: "2.308",
    },
    // Buy 阶梯在 mark 上方 = 主动侧，系数 1，保守取 mark 口径
    {
      name: "Buy 阶梯在 mark 上方（主动侧）",
      side: "buy",
      start: "60000",
      end: "70000",
      max: "2",
      over: "2.001",
    },
    // Sell 阶梯在 mark 下方 = 主动侧
    {
      name: "Sell 阶梯在 mark 下方（主动侧）",
      side: "sell",
      start: "40000",
      end: "30000",
      max: "3",
      over: "3.001",
    },
  ] as const)("$name：== Max 放行，> Max → insufficientMargin 且不可提交", (c) => {
    const ladder = { side: c.side, scaleStartPrice: c.start, scaleEndPrice: c.end };
    const equal = assess(scale({ ...ladder, sizeInput: c.max }), ctx({ capacity }));
    const exceeded = assess(scale({ ...ladder, sizeInput: c.over }), ctx({ capacity }));

    expect(equal.codes).not.toContain("insufficientMargin");
    expect(equal.canSubmit).toBe(true);
    expect(exceeded.button).toBe("attemptable");
    expect(exceeded.canSubmit).toBe(false);
    expect(exceeded.vars).toBeNull();
    expect(exceeded.codes).toContain("insufficientMargin");
  });

  it("超 Max 但未超杠杆可开量（tier 封顶）→ exceedsMaxPosition", () => {
    const tierCapped = new TradeCapacity({
      tradingMode: { marginMode: "cross", leverage: 10 },
      coin: "BTC",
      availableToTrade: ["100000", "100000"],
      maxTradeSzs: ["2", "2"],
      markPx: "50000",
    });
    const a = assess(
      scale({ scaleStartPrice: "60000", scaleEndPrice: "70000", sizeInput: "3" }),
      ctx({ capacity: tierCapped }),
    );
    expect(a.codes).toContain("exceedsMaxPosition");
    expect(a.codes).not.toContain("insufficientMargin");
  });

  it("value basis 也按 resolved size 判超量", () => {
    const a = assess(
      scale({
        orderBasis: "value",
        sizeInput: "",
        valueInput: "100100", // ÷35000 = 2.86 > 2.857
        scaleStartPrice: "40000",
        scaleEndPrice: "30000",
      }),
      ctx({ capacity }),
    );
    expect(a.codes).toContain("insufficientMargin");
  });

  it("reduce-only / capacity 未到 / 阶梯非法 → 不产出超量 blocker", () => {
    const over = { scaleStartPrice: "40000", scaleEndPrice: "30000", sizeInput: "100" };
    expect(assess(scale({ ...over, reduceOnly: true }), ctx({ capacity })).codes).not.toContain(
      "insufficientMargin",
    );
    expect(assess(scale(over), ctx()).codes).not.toContain("insufficientMargin");
    const invalid = assess(scale({ ...over, scaleTotalOrders: "1" }), ctx({ capacity }));
    expect(invalid.codes).toContain("invalidScaleOrders");
    expect(invalid.codes).not.toContain("insufficientMargin");
    expect(invalid.codes).not.toContain("exceedsMaxPosition");
  });
});
