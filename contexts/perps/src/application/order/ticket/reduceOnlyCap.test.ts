/**
 * SIGLA-65 —— reduce-only 的 size 上限 / Max 口径；Cost 由 SIGLA-215 对齐官方全额初始保证金。
 *
 * 判官 = 官方前端 bundle（`app.hyperliquid-testnet.xyz/static/js/main.804cf997.js`，反混淆逐字）：
 *
 * ```
 * // 下单区容器：ve = isReduceOnly、A = isBuy、Pe = szi
 * if (ve) { const e = Pe > 0;
 *   je = e === A ? 0 : Math.abs(Pe);   // nonLeverageCapMaxTradeSz
 *   Oe = e === A ? 0 : Math.abs(Pe); } // maxTradeSz —— 服务端 maxTradeSzs 被整体顶替，不取 min
 * // TradingInputs（滑杆）：Z = U>0===I ? 0 : Math.abs(U); q = L ? Z : F   ← 同一个数当分母
 * // footer：reduce-only 展示 N/A；普通单按全额初始保证金展示，不抵扣已有持仓。
 * ```
 *
 * 场景锚票面复现：ETH short 0.2、mark 1880、cross 20x、服务端 maxTradeSzs = [5.8657, 5.8657]。
 */
import { describe, expect, it } from "vitest";

import type { Address } from "@sigla/shared-kernel";
import { DEFAULT_MAX_SLIPPAGE_BPS } from "@sigla/trading-kernel";

import { AccountSummary } from "../../../domain/entities/AccountSummary";
import { PerpMarket } from "../../../domain/entities/PerpMarket";
import { Position } from "../../../domain/entities/Position";
import { TradeCapacity } from "../../../domain/entities/TradeCapacity";
import type { OrderDraft } from "../../../domain/value-objects/orderDraftTypes";
import { orderDraftTestDriver, seedOrderDraft } from "../../../testing";
import {
  orderDraftPatchForBookLevel,
  orderDraftPatchForSizeRatio,
  resolveOrderSize,
  resolveOrderSizeRatio,
  type OrderSizeContext,
} from "../submit/OrderSubmission";
import { probeTicket } from "./__fixtures__/ticketProbe";
import { estimateOrderFooterFromDraft } from "./estimateOrderFooter";

const ADDR = "0x1111111111111111111111111111111111111111" as unknown as Address;
const MARK = "1880";

function ethMarket(): PerpMarket {
  return new PerpMarket({
    coin: "ETH",
    assetIndex: 1,
    szDecimals: 4,
    maxLeverage: 25,
    onlyIsolated: false,
    isDelisted: false,
  });
}

function shortEth(size = "-0.2"): Position {
  return new Position({
    coin: "ETH",
    signedSize: size,
    entryPrice: MARK,
    leverage: 20,
    marginMode: "cross",
  });
}

function account(positions: ReadonlyArray<Position>): AccountSummary {
  return new AccountSummary({
    address: ADDR,
    accountValue: "1000",
    totalMarginUsed: "18.8",
    withdrawable: "980",
    positions,
    crossAccountValue: "1000",
    maintenanceMarginUsed: "7.52",
  });
}

const capacity = new TradeCapacity({
  tradingMode: { marginMode: "cross", leverage: 10 },
  coin: "ETH",
  availableToTrade: ["11026.5", "11026.5"],
  maxTradeSzs: ["5.8657", "5.8657"],
  markPx: MARK,
});

function draft(overrides: Partial<OrderDraft> = {}): OrderDraft {
  return {
    side: "buy",
    tab: "market",
    orderBasis: "size",
    sizeInput: "0.2",
    valueInput: "",
    marginInput: "",
    price: MARK,
    triggerPrice: "",
    tif: "Gtc",
    reduceOnly: true,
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

function sizeCtx(positions: ReadonlyArray<Position>): OrderSizeContext {
  return {
    market: ethMarket(),
    leverage: 20,
    marginMode: "cross",
    canUseTradingMode: true,
    account: account(positions),
    capacity,
  };
}

function footer(orderDraft: OrderDraft, positions: ReadonlyArray<Position>) {
  return estimateOrderFooterFromDraft({
    canUseTradingMode: true,
    market: ethMarket(),
    draft: orderDraft,
    leverage: 20,
    marginMode: "cross",
    account: account(positions),
    accountMode: "dexAbstraction",
    markPrice: MARK,
    midPrice: MARK,
    capacity,
  });
}

describe("reduce-only 派生滑杆分母 = 减仓方向持仓量（SIGLA-65）", () => {
  it("空头 0.2：买侧 100% → 0.2（不是服务端 5.8657）", () => {
    expect(resolveOrderSizeRatio(draft({ side: "buy" }), sizeCtx([shortEth()]))).toBe(100);
  });

  it("空头 0.2：卖侧（同向加仓）100% → 0", () => {
    expect(resolveOrderSizeRatio(draft({ side: "sell" }), sizeCtx([shortEth()]))).toBe(0);
  });

  it("多头 0.2：卖侧 100% → 0.2、买侧 → 0", () => {
    const long = [shortEth("0.2")];
    expect(resolveOrderSizeRatio(draft({ side: "sell" }), sizeCtx(long))).toBe(100);
    expect(resolveOrderSizeRatio(draft({ side: "buy" }), sizeCtx(long))).toBe(0);
  });

  it("无持仓：两侧 100% 均 → 0", () => {
    expect(resolveOrderSizeRatio(draft({ side: "buy" }), sizeCtx([]))).toBe(0);
    expect(resolveOrderSizeRatio(draft({ side: "sell" }), sizeCtx([]))).toBe(0);
  });

  it.each([100, 50, 0])("已读空仓账户：比例 %s 经公开编辑口清空三档输入（SIGLA-1162）", (ratio) => {
    const context = orderDraftTestDriver.createContext(sizeCtx([]));
    for (const [orderBasis, field] of [
      ["size", "sizeInput"],
      ["value", "valueInput"],
      ["margin", "marginInput"],
    ] as const) {
      seedOrderDraft(draft({ orderBasis, valueInput: "376", marginInput: "18.8" }), "ETH");
      expect(
        orderDraftTestDriver.dispatch({ type: "applySizeRatio", ratio }, context),
      ).toMatchObject({
        status: "accepted",
        changed: true,
      });
      expect(orderDraftTestDriver.read()[field]).toBe("");
    }
  });

  it.each([
    [100, "0.2"],
    [50, "0.1"],
  ] as const)("多仓 RO 反向比例 %s 仍反填 %s（SIGLA-1162）", (ratio, sizeInput) => {
    const context = orderDraftTestDriver.createContext(sizeCtx([shortEth("0.2")]));
    seedOrderDraft(draft({ side: "sell", sizeInput: "0.3" }), "ETH");
    expect(orderDraftTestDriver.dispatch({ type: "applySizeRatio", ratio }, context)).toMatchObject(
      {
        status: "accepted",
        changed: true,
      },
    );
    expect(orderDraftTestDriver.read().sizeInput).toBe(sizeInput);
  });

  it("50% 写回持仓量的一半，随后派生仍为 50", () => {
    const context = sizeCtx([shortEth()]);
    const next = {
      ...draft({ side: "buy" }),
      ...orderDraftPatchForSizeRatio(draft(), context, 50),
    };
    expect(resolveOrderSize(next, context)).toBe("0.1");
    expect(resolveOrderSizeRatio(next, context)).toBe(50);
  });

  it("未勾 reduce-only 时仍走服务端逐方向额度（SIGLA-70 口径不回退）", () => {
    expect(
      resolveOrderSize(
        draft({ side: "buy", reduceOnly: false, sizeInput: "5.8657" }),
        sizeCtx([shortEth()]),
      ),
    ).toBe("5.8657");
  });
});

describe("reduce-only 超量提交门控（SIGLA-65）", () => {
  // 经 runtime 测试面（ADR-0107 决策 6）；`codes` 为一次提交尝试后可见的原因。
  function assess(orderDraft: OrderDraft, positions: ReadonlyArray<Position>) {
    const { verdict, codes } = probeTicket(orderDraft, {
      ...sizeCtx(positions),
      maxSlippageBps: DEFAULT_MAX_SLIPPAGE_BPS,
      mid: MARK,
      mark: MARK,
    });
    return {
      ...verdict,
      vars: verdict.canSubmit ? verdict.vars : null,
      codes,
    };
  }

  it("手填 5.8 > 持仓 0.2 → reduceOnlyTooLarge、不可提交、无 vars", () => {
    const a = assess(draft({ sizeInput: "5.8" }), [shortEth()]);

    expect(a.codes).toContain("reduceOnlyTooLarge");
    expect(a.feedback.get("size")).toEqual({ code: "reduceOnlyTooLarge", field: "size" });
    expect(a.footer.orderValue.kind).toBe("value");
    expect(a.canSubmit).toBe(false);
    expect(a.vars).toBeNull();
  });

  it("手填 0.2 = 持仓量 → 放行", () => {
    const a = assess(draft({ sizeInput: "0.2" }), [shortEth()]);

    expect(a.codes).toEqual([]);
    expect(a.canSubmit).toBe(true);
  });

  it("勾了 reduce-only 但无持仓 → 恒拦（官方 `0 === je` 同款）", () => {
    const a = assess(draft({ sizeInput: "0.1" }), []);

    expect(a.codes).toContain("reduceOnlyTooLarge");
  });

  it("同向（空头点卖）→ 可减量 0 ⇒ 拦", () => {
    const a = assess(draft({ side: "sell", sizeInput: "0.1" }), [shortEth()]);

    expect(a.codes).toContain("reduceOnlyTooLarge");
  });

  // SIGLA-1091：主原因上按钮（`Reduce Only Too Large`），尝试前就得是 RO——不能被 missingSize 盖住。
  it.each([
    ["无持仓 + Size 空", draft({ sizeInput: "" }), []],
    ["同向（空头点卖）+ Size 空", draft({ side: "sell", sizeInput: "" }), [shortEth()]],
    ["同向（空头点卖）+ Size 0.1", draft({ side: "sell", sizeInput: "0.1" }), [shortEth()]],
    ["超量 5.8 > 持仓 0.2", draft({ sizeInput: "5.8" }), [shortEth()]],
  ] as const)("%s → 尝试前主原因即 reduceOnlyTooLarge", (_label, orderDraft, positions) => {
    const a = assess(orderDraft, positions);

    expect(a.reason?.code).toBe("reduceOnlyTooLarge");
    expect(a.canSubmit).toBe(false);
  });

  it.each(["limit", "scale", "twap", "trailingStop", "chase"] as const)(
    "%s 页签无仓 + Size 空同样以 reduceOnlyTooLarge 为主原因",
    (tab) => {
      const a = assess(draft({ tab, sizeInput: "" }), []);

      expect(a.reason?.code).toBe("reduceOnlyTooLarge");
    },
  );

  // 触发单在触发时刻才结算 reduce-only，挂单时的持仓不代表触发时的持仓：官方前端对 Stop / Take
  // 不预拦，超仓 / 无仓的 RO 触发单照挂成功（testnet 实测 oid 62088019562 / 62088186723，SIGLA-1091）。
  it.each([
    ["stopMarket", "sell", "多头 0.2 超量 5", "1800", [shortEth("0.2")]],
    ["takeMarket", "sell", "多头 0.2 超量 5", "2000", [shortEth("0.2")]],
    ["stopLimit", "buy", "无仓", "2000", []],
    ["takeLimit", "buy", "无仓", "1800", []],
  ] as const)(
    "%s %s（%s）：勾 RO 不预拦 reduceOnlyTooLarge，可提交且 wire 带 reduceOnly",
    (tab, side, _label, triggerPrice, positions) => {
      const a = assess(draft({ tab, side, sizeInput: "5", triggerPrice }), positions);

      expect(a.codes).not.toContain("reduceOnlyTooLarge");
      expect(a.canSubmit).toBe(true);
      expect(a.vars).toMatchObject({ kind: "trigger", reduceOnly: true });
    },
  );

  it("USDC 口径越量（value 400 ≈ 0.21 > 持仓 0.2）→ reduceOnlyTooLarge", () => {
    const a = assess(draft({ orderBasis: "value", sizeInput: "", valueInput: "400" }), [
      shortEth(),
    ]);

    expect(a.reason?.code).toBe("reduceOnlyTooLarge");
  });

  it("可减量 > 0 且 Size 空 → 仍是 missingSize（只在填了且越量时拦）", () => {
    const a = assess(draft({ sizeInput: "" }), [shortEth()]);

    expect(a.reason?.code).toBe("missingSize");
    expect(a.codes).not.toContain("reduceOnlyTooLarge");
  });

  it("可减量 0 + Size 空：尝试后数量框提示 RO 而非「填数量」", () => {
    const { attempted } = probeTicket(draft({ sizeInput: "" }), {
      ...sizeCtx([]),
      maxSlippageBps: DEFAULT_MAX_SLIPPAGE_BPS,
      mid: MARK,
      mark: MARK,
    });

    expect(attempted.feedback.get("size")?.code).toBe("reduceOnlyTooLarge");
  });

  it("滑杆 100% 写回后不会触发超量", () => {
    const context = sizeCtx([shortEth()]);
    const next = { ...draft(), ...orderDraftPatchForSizeRatio(draft(), context, 100) };
    const a = assess(next, [shortEth()]);

    expect(a.codes).toEqual([]);
  });

  it("未勾 reduce-only：手填 5.8 照旧放行（不误伤开仓路径）", () => {
    const a = assess(draft({ sizeInput: "5.8", reduceOnly: false }), [shortEth()]);

    expect(a.codes).toEqual([]);
  });
});

// 刻意偏离官方，见 ADR-0103 决策 3：官方 RO 下回填全量累计、由 `Reduce Only Too Large` 按钮态拦；
// Sigla 夹到当前方向可减仓量（同向 / 无仓 ⇒ 清空），SIGLA-1112 裁决维持。
describe("reduce-only 盘口累计量回填（刻意偏离官方，见 ADR-0103 决策 3）", () => {
  it("按当前下单方向可减量截断", () => {
    const patch = orderDraftPatchForBookLevel(
      draft({ side: "buy", reduceOnly: true }),
      { market: ethMarket(), account: account([shortEth()]), capacity },
      {
        level: { px: MARK, total: "5", totalQuote: "2350" },
        side: "bid",
        column: "total",
        unit: "base",
      },
    );
    expect(patch).toMatchObject({ sizeInput: "0.2", orderBasis: "size" });
  });

  it("累计量小于可减量时取累计量（min 而非恒填可减量）", () => {
    const patch = orderDraftPatchForBookLevel(
      draft({ side: "buy", reduceOnly: true }),
      { market: ethMarket(), account: account([shortEth()]), capacity },
      {
        level: { px: MARK, total: "0.15", totalQuote: "282" },
        side: "ask",
        column: "size",
        unit: "base",
      },
    );
    expect(patch).toMatchObject({ sizeInput: "0.15", orderBasis: "size" });
  });

  it.each([
    ["bid", "size", "base", "0.2"],
    ["ask", "total", "base", "0.2"],
    ["bid", "total", "quote", "376"],
    ["ask", "size", "quote", "376"],
  ] as const)(
    "%s 行的 %s/%s 均按当前方向可减仓量 cap 且不翻 side",
    (side, column, unit, expected) => {
      const patch = orderDraftPatchForBookLevel(
        draft({ side: "buy", reduceOnly: true }),
        { market: ethMarket(), account: account([shortEth()]), capacity },
        {
          level: { px: MARK, total: "5", totalQuote: "2400" },
          side,
          column,
          unit,
        },
      );
      expect(patch).toMatchObject(
        unit === "base"
          ? { sizeInput: expected, orderBasis: "size" }
          : { valueInput: expected, orderBasis: "value" },
      );
    },
  );

  it.each([
    ["size", "base", []],
    ["total", "base", [shortEth()]],
    ["size", "quote", []],
    ["total", "quote", [shortEth()]],
  ] as const)("无可减仓量时 %s/%s 清空回填值", (column, unit, positions) => {
    const patch = orderDraftPatchForBookLevel(
      draft({ side: "sell", reduceOnly: true }),
      { market: ethMarket(), account: account(positions), capacity },
      {
        level: { px: MARK, total: "5", totalQuote: "2400" },
        side: "bid",
        column,
        unit,
      },
    );
    expect(patch).toMatchObject(
      unit === "base"
        ? { sizeInput: "", orderBasis: "size" }
        : { valueInput: "", orderBasis: "value" },
    );
  });
});

describe("reduce-only footer 的 Max / Cost（SIGLA-65 / SIGLA-215）", () => {
  it("空头 0.2：Max 买侧 = 0.2、卖侧 = 0", () => {
    const result = footer(draft({ sizeInput: "0.1" }), [shortEth()]);

    expect(result?.buy.maxSize.toFixed()).toBe("0.2");
    expect(result?.sell.maxSize.toFixed()).toBe("0");
  });

  it("reduce-only：底层 Cost 仍按本单全额保证金估值，展示层表达 N/A", () => {
    const result = footer(draft({ sizeInput: "0.1" }), [shortEth()]);

    expect(result?.buy.cost.toFixed(2)).toBe("9.40");
    expect(result?.sell.cost.toFixed(2)).toBe("9.40");
  });

  it("未勾 reduce-only：Max 走服务端额度、Cost 不抵扣已有持仓", () => {
    const result = footer(draft({ sizeInput: "0.1", reduceOnly: false }), [shortEth()]);

    expect(result?.buy.maxSize.toFixed(4)).toBe("5.8657");
    expect(result?.buy.cost.toFixed(2)).toBe("9.40");
  });
});
