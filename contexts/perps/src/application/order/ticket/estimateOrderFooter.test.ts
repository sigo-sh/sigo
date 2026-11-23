import { describe, expect, it } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import { AccountSummary } from "../../../domain/entities/AccountSummary";
import { PerpMarket } from "../../../domain/entities/PerpMarket";
import { Position } from "../../../domain/entities/Position";
import { TradeCapacity } from "../../../domain/entities/TradeCapacity";
import type { OrderDraft } from "../../../domain/value-objects/orderDraftTypes";
import { estimateOrderFooter, estimateOrderFooterFromDraft } from "./estimateOrderFooter";

const ADDRESS = "0x1111111111111111111111111111111111111111" as Address;

function aaveMarket(): PerpMarket {
  return new PerpMarket({
    coin: "AAVE",
    assetIndex: 21,
    szDecimals: 2,
    maxLeverage: 10,
    onlyIsolated: false,
    isDelisted: false,
  });
}

function account(positions: ReadonlyArray<Position> = []): AccountSummary {
  return new AccountSummary({
    address: ADDRESS,
    accountValue: "1.407166",
    totalMarginUsed: "0.9423",
    withdrawable: "0",
    positions,
    spotUsdcTotal: "997.464477",
    totalUnrealizedPnl: "3.354",
    crossAccountValue: "1.407166",
    maintenanceMarginUsed: "0.37692",
  });
}

/** 盘口（mid 93.2275 两侧各一档，深度足够）：强平价的 totalNtlPos 走 walk（SIGLA-97）。 */
const BOOK = {
  asks: [{ px: "93.24", sz: "100" }],
  bids: [{ px: "93.215", sz: "100" }],
};

function draft(overrides: Partial<OrderDraft> = {}): OrderDraft {
  return {
    side: "buy",
    tab: "limit",
    orderBasis: "value",
    sizeInput: "",
    valueInput: "2000",
    marginInput: "",
    price: "90",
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

function estimate(orderDraft: OrderDraft, accountSummary = account()) {
  return estimateOrderFooterFromDraft({
    canUseTradingMode: true,
    market: aaveMarket(),
    draft: orderDraft,
    leverage: 10,
    marginMode: "cross",
    account: accountSummary,
    accountMode: "unifiedAccount",
    markPrice: "93.215",
    midPrice: "93.2275",
    book: BOOK,
  });
}

describe("estimateOrderFooterFromDraft — SIGLA-17", () => {
  // 回归闸：value / margin 两个 basis 对市价类要靠 ctx.mark ?? ctx.mid 折算 size；
  // 估算入口曾漏喂这两个价格 → size 恒 0 → 整个 estimate 返回 null，
  // 表现为切到 USDT / Margin 单位后 Order value / Margin / 强平价全塌成 "—"。
  it("USDT（notional）单位的市价单仍出估算，不因缺 mark/mid 折算价而塌成 null", () => {
    const result = estimate(
      draft({
        tab: "market",
        orderBasis: "value",
        sizeInput: "",
        valueInput: "93.215",
        price: "",
      }),
    );

    expect(result).not.toBeNull();
    expect(result?.orderValue?.toFixed()).toBe("93.2275");
    expect(result?.buy.cost.toFixed()).toBe("9.32275");
  });

  it("Margin 单位的市价单同样出估算（margin × 杠杆 ÷ 价）", () => {
    const result = estimate(
      draft({
        tab: "market",
        orderBasis: "margin",
        sizeInput: "",
        valueInput: "",
        marginInput: "9.3215",
        price: "",
      }),
    );

    expect(result).not.toBeNull();
    expect(result?.orderValue?.toFixed()).toBe("93.2275");
  });

  it("Market 的 Order Value 与 Margin Required 按 mid 估值，对齐官方", () => {
    const result = estimate(
      draft({
        tab: "market",
        orderBasis: "size",
        sizeInput: "1",
        valueInput: "",
        price: "",
      }),
    );

    expect(result?.orderValue?.toFixed()).toBe("93.2275");
    expect(result?.buy.cost.toFixed()).toBe("9.32275");
    expect(result?.sell.cost.toFixed()).toBe("9.32275");
  });

  it("Market 缺少 mid 时不发布 footer 估算，不用 mark 冒充", () => {
    const result = estimateOrderFooterFromDraft({
      canUseTradingMode: true,
      market: aaveMarket(),
      draft: draft({
        tab: "market",
        orderBasis: "size",
        sizeInput: "1",
        valueInput: "",
        price: "",
      }),
      leverage: 10,
      marginMode: "cross",
      account: account(),
      accountMode: "unifiedAccount",
      markPrice: "93.215",
      book: BOOK,
    });

    expect(result).toBeNull();
  });

  it("Value 2000 按限价换算成 22.22 AAVE，并显示双侧 199.98 USDC 保证金", () => {
    const result = estimate(draft());

    expect(result).not.toBeNull();
    expect(result?.buy.cost.toFixed(2)).toBe("199.98");
    expect(result?.sell.cost.toFixed(2)).toBe("199.98");
  });

  it("Margin 200 按杠杆和限价换算数量，不依赖隐藏的旧 sizeInput", () => {
    const result = estimate(
      draft({
        orderBasis: "margin",
        sizeInput: "1",
        valueInput: "",
        marginInput: "200",
      }),
    );

    expect(result?.buy.cost.toFixed(2)).toBe("199.98");
    expect(result?.sell.cost.toFixed(2)).toBe("199.98");
  });

  it("当前 Value 为空时不读取隐藏的旧 sizeInput，footer 返回空", () => {
    const result = estimate(draft({ sizeInput: "1", valueInput: "" }));

    expect(result).toBeNull();
  });

  it("非法 lot 精度不参与 footer 估算", () => {
    const result = estimate(
      draft({
        orderBasis: "size",
        sizeInput: "0.123",
        valueInput: "",
      }),
    );

    expect(result).toBeNull();
  });

  it("非法 tick 精度不参与 footer 估算", () => {
    const result = estimate(draft({ price: "93.2151" }));

    expect(result).toBeNull();
  });

  it("强平价锚点恒 markPx，只有挂在被动侧的限价才顶替（ADR-0101）", () => {
    const result = estimate(draft());

    // 买侧限价 90 低于 mark 93.215 = 被动侧 → 锚点顶替为 90；买侧 walk 吃不到低于 90 的 ask
    // ⇒ clearing = bound = 限价 90（与旧口径同值）。
    expect(result?.buy.liquidationPrice?.toFixed(3)).toBe("47.502");
    // 卖侧限价 90 会立刻吃单（主动侧）→ 锚点仍是 mark 93.215，不是可成交的 mid 93.2275。
    // 名义价值走盘口 walk：卖侧吃 bids 首档 93.215（SIGLA-97）——旧口径拿 mid 93.2275 算，
    // 印 131.512，差在末位。
    expect(result?.sell.liquidationPrice?.toFixed(3)).toBe("131.513");
  });

  it.each([
    { size: "0.1", expected: "7.20" },
    { size: "1", expected: "72.00" },
  ])("已有多仓时 Sell $size @1800 的 Cost 仍按本单全额保证金展示", ({ size, expected }) => {
    const market = new PerpMarket({
      coin: "ETH",
      assetIndex: 1,
      szDecimals: 4,
      maxLeverage: 25,
      onlyIsolated: false,
      isDelisted: false,
    });
    const long = new Position({
      coin: "ETH",
      signedSize: "0.5929",
      entryPrice: "1800",
      leverage: 25,
      marginMode: "isolated",
    });
    const result = estimateOrderFooter({
      market,
      leverage: 25,
      marginMode: "isolated",
      size,
      costPrice: "1800",
      buyPrice: "1800",
      sellPrice: "1800",
      position: long,
    });

    expect(result.buy.cost.toFixed(2)).toBe(expected);
    expect(result.sell.cost.toFixed(2)).toBe(expected);
  });

  it("reduce-only 仍保留本单全额保证金估值，展示层负责表达 N/A", () => {
    const short = new Position({
      coin: "AAVE",
      signedSize: "-1",
      entryPrice: "90",
      leverage: 10,
      marginMode: "cross",
    });
    const result = estimate(
      draft({
        orderBasis: "size",
        sizeInput: "1",
        valueInput: "",
        reduceOnly: true,
      }),
      account([short]),
    );

    expect(result?.buy.cost.toFixed()).toBe("9");
    expect(result?.sell.cost.toFixed()).toBe("9");
  });

  it.each([
    ["stopLimit", "80", "100", "80.00", "8.00"],
    ["takeLimit", "80", "100", "80.00", "8.00"],
    ["stopMarket", "", "100", "93.22", "9.32"],
    ["takeMarket", "", "100", "93.22", "9.32"],
  ] as const)(
    "%s 发布明确的 Order Value 与 Est. Margin Required",
    (tab, price, triggerPrice, orderValue, marginRequired) => {
      const result = estimate(
        draft({
          tab,
          orderBasis: "size",
          sizeInput: "1",
          valueInput: "",
          price,
          triggerPrice,
        }),
      );

      expect(result?.orderValue?.toFixed(2)).toBe(orderValue);
      expect(result?.marginRequirement.kind).toBe("estimatedMarginRequired");
      expect(result?.marginRequirement.buy.toFixed(2)).toBe(marginRequired);
      expect(result?.marginRequirement.sell.toFixed(2)).toBe(marginRequired);
    },
  );

  // SIGLA-1117：条件市价单 Margin Required 锚 mark（= Order Value ÷ 杠杆），trigger 只决定强平价锚点。
  describe.each(["stopMarket", "takeMarket"] as const)("%s Margin Required 锚 mark", (tab) => {
    const conditional = (
      triggerPrice: string,
      side: OrderDraft["side"] = "buy",
      accountSummary = account(),
    ) =>
      estimate(
        draft({
          tab,
          side,
          orderBasis: "size",
          sizeInput: "1",
          valueInput: "",
          price: "",
          triggerPrice,
        }),
        accountSummary,
      );

    it.each([
      ["mark × 1.15", "107.2"],
      ["mark × 0.85", "79.23"],
    ])("trigger = %s 时 margin 不随 trigger 变（size × mark ÷ 杠杆）", (_, triggerPrice) => {
      for (const side of ["buy", "sell"] as const) {
        const result = conditional(triggerPrice, side);
        expect(result?.orderValue?.toFixed()).toBe("93.215");
        expect(result?.marginRequirement.buy.toFixed()).toBe("9.3215");
        expect(result?.marginRequirement.sell.toFixed()).toBe("9.3215");
        expect(result?.buy.orderEstimate.initialMargin.toFixed()).toBe("9.3215");
        expect(result?.sell.orderEstimate.initialMargin.toFixed()).toBe("9.3215");
      }
    });

    it("trigger 为空、size 有值：Order Value 与 Margin Required 按 mark 出值", () => {
      const result = conditional("");
      expect(result).not.toBeNull();
      expect(result?.orderValue?.toFixed()).toBe("93.215");
      expect(result?.marginRequirement.buy.toFixed()).toBe("9.3215");
      expect(result?.marginRequirement.sell.toFixed()).toBe("9.3215");
    });

    it("强平价不随 trigger 变（锚 mark、名义额走盘口 walk），trigger 为空也出值", () => {
      // 账户净值足够，强平价有解（缺省小账户下单后无解 ⇒ null，钉不住）。
      const funded = new AccountSummary({
        address: ADDRESS,
        accountValue: "50",
        totalMarginUsed: "0",
        withdrawable: "50",
        positions: [],
      });
      for (const side of ["buy", "sell"] as const) {
        const empty = conditional("", side, funded);
        expect(empty).not.toBeNull();
        expect(empty?.[side].liquidationPrice).not.toBeNull();
        for (const triggerPrice of ["107.2", "79.23"]) {
          const result = conditional(triggerPrice, side, funded);
          expect(result?.buy.liquidationPrice?.toFixed()).toBe(
            empty?.buy.liquidationPrice?.toFixed(),
          );
          expect(result?.sell.liquidationPrice?.toFixed()).toBe(
            empty?.sell.liquidationPrice?.toFixed(),
          );
        }
      }
    });
  });

  it("条件市价单缺少 mark 时 Order Value / Margin 不可估算，不拿 trigger 顶替", () => {
    const result = estimateOrderFooterFromDraft({
      canUseTradingMode: true,
      market: aaveMarket(),
      draft: draft({
        tab: "stopMarket",
        orderBasis: "size",
        sizeInput: "1",
        valueInput: "",
        price: "",
        triggerPrice: "100",
      }),
      leverage: 10,
      marginMode: "cross",
      account: account(),
      accountMode: "unifiedAccount",
      midPrice: "93.2275",
      book: BOOK,
    });

    expect(result).toBeNull();
  });
});

/**
 * SIGLA-70 回归：footer 的 Max 一栏曾走 `MarginService.maxOrderSize`（账户级可用保证金反算，
 * 买卖同值），比官方买侧少约 3%。判官是 HL 服务端逐侧值 `activeAssetData.maxTradeSzs[side]`。
 */
describe("estimateOrderFooterFromDraft — Max 逐方向（SIGLA-70）", () => {
  const capacity = new TradeCapacity({
    tradingMode: { marginMode: "cross", leverage: 10 },
    coin: "AAVE",
    availableToTrade: ["584.97002", "534.196385"],
    maxTradeSzs: ["6.1592", "5.6246"],
    markPx: "93.215",
  });

  function estimateWithCapacity(orderDraft: OrderDraft, accountSummary = account()) {
    return estimateOrderFooterFromDraft({
      canUseTradingMode: true,
      market: aaveMarket(),
      draft: orderDraft,
      leverage: 10,
      marginMode: "cross",
      account: accountSummary,
      accountMode: "unifiedAccount",
      markPrice: "93.215",
      midPrice: "93.2275",
      capacity,
    });
  }

  it("买卖两侧各取自己那一档 maxTradeSzs（买侧限价 90 在被动侧 → 按 mark/limit 换算）", () => {
    const result = estimateWithCapacity(draft());

    // 买侧限价 90 < mark 93.215 = 被动侧 → 6.1592 × 93.215 ÷ 90
    expect(result?.buy.maxSize.toFixed(4)).toBe("6.3792");
    // 卖侧限价 90 是主动侧 → 不换算，直接取服务端值
    expect(result?.sell.maxSize.toFixed(4)).toBe("5.6246");
  });

  it("无 capacity（未连钱包 / 首帧未到）→ 两侧 Max 归 0，不拿账户级标量顶替", () => {
    const result = estimate(draft());

    expect(result?.buy.maxSize.toFixed()).toBe("0");
    expect(result?.sell.maxSize.toFixed()).toBe("0");
  });

  it("普通单已有反向持仓仍直取服务端逐方向 Max，不在客户端重复加持仓量", () => {
    const short = new Position({
      coin: "AAVE",
      signedSize: "-1",
      entryPrice: "90",
      leverage: 10,
      marginMode: "cross",
    });
    const result = estimateWithCapacity(draft(), account([short]));

    expect(result?.buy.maxSize.toFixed(4)).toBe("6.3792");
    expect(result?.sell.maxSize.toFixed(4)).toBe("5.6246");
  });
});
