import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { encodeChaseCloid } from "../calculators/chaseCloid";
import type { OpenOrder } from "./AccountDto";
import {
  isTrailingStopOrderType,
  Order,
  orderFromOpenOrder,
  TRAILING_STOP_ORDER_TYPE,
  type OrderFields,
} from "./Order";

function makeOrder(overrides: Partial<OrderFields> = {}): Order {
  return new Order({
    oid: 123,
    coin: "ETH",
    side: "buy",
    limitPrice: "2311",
    size: "1.5",
    originalSize: "2",
    timestamp: 1_700_000_000_000,
    reduceOnly: false,
    orderType: "Limit",
    triggerCondition: "N/A",
    triggerPrice: "0",
    tif: "Gtc",
    isPositionTpsl: false,
    attachedTpslLegs: [],
    ...overrides,
  });
}

describe("Order — 构造 & 字段", () => {
  it("字段保真 + 金融值 BigNumber 化", () => {
    const o = makeOrder();
    expect(o.oid).toBe(123);
    expect(o.coin).toBe("ETH");
    expect(o.side).toBe("buy");
    expect(o.limitPrice).toBeInstanceOf(BigNumber);
    expect(o.limitPrice.toFixed()).toBe("2311");
    expect(o.size.toFixed()).toBe("1.5");
    expect(o.originalSize.toFixed()).toBe("2");
    expect(o.timestamp).toBe(1_700_000_000_000);
    expect(o.reduceOnly).toBe(false);
  });
});

describe("Order — isBuy", () => {
  it("buy → true", () => {
    expect(makeOrder({ side: "buy" }).isBuy).toBe(true);
  });

  it("sell → false", () => {
    expect(makeOrder({ side: "sell" }).isBuy).toBe(false);
  });
});

describe("Order — filledSize", () => {
  it("filledSize = originalSize − size（部分成交）", () => {
    const o = makeOrder({ originalSize: "2", size: "1.5" });
    expect(o.filledSize.toFixed()).toBe("0.5");
  });

  it("全未成交 → 0", () => {
    const o = makeOrder({ originalSize: "2", size: "2" });
    expect(o.filledSize.toFixed()).toBe("0");
  });

  it("BigNumber 精度（不丢精度）", () => {
    const o = makeOrder({ originalSize: "0.3", size: "0.1" });
    expect(o.filledSize.toFixed()).toBe("0.2");
  });
});

describe("Order — fillProgressText（成交进度整数百分比）", () => {
  it("部分成交 → 四舍五入整数 %", () => {
    // filled 0.5 / orig 2 = 25%
    expect(makeOrder({ originalSize: "2", size: "1.5" }).fillProgressText).toBe("25%");
  });

  it("全未成交（resting）→ 0%", () => {
    expect(makeOrder({ originalSize: "2", size: "2" }).fillProgressText).toBe("0%");
  });

  it("原始量为 0（保护）→ 0%（不除零）", () => {
    expect(makeOrder({ originalSize: "0", size: "0" }).fillProgressText).toBe("0%");
  });
});

describe("Order — directionLabel（方向语义，含 reduceOnly Close 变体）", () => {
  it("buy 非 reduceOnly → Long", () => {
    expect(makeOrder({ side: "buy", reduceOnly: false }).directionLabel).toBe("Long");
  });

  it("sell 非 reduceOnly → Short", () => {
    expect(makeOrder({ side: "sell", reduceOnly: false }).directionLabel).toBe("Short");
  });

  it("buy + reduceOnly → Close Short（买入平空）", () => {
    expect(makeOrder({ side: "buy", reduceOnly: true }).directionLabel).toBe("Close Short");
  });

  it("sell + reduceOnly → Close Long（卖出平多）", () => {
    expect(makeOrder({ side: "sell", reduceOnly: true }).directionLabel).toBe("Close Long");
  });
});

describe("Order — takeProfitLegs / stopLossLegs（按 kind 分组，供壳判定能否单值展示）", () => {
  const TP_LEG = {
    kind: "takeProfit" as const,
    execution: "limit" as const,
    triggerCondition: "Price above 2000",
    triggerPrice: "2000",
    limitPrice: "1995",
    size: "0.01",
  };
  const SL_LEG = {
    kind: "stopLoss" as const,
    execution: "market" as const,
    triggerCondition: "Price below 1600",
    triggerPrice: "1600",
    limitPrice: "1440",
    size: "0.01",
  };

  it("无腿：两组皆空", () => {
    const o = makeOrder({ attachedTpslLegs: [] });
    expect(o.takeProfitLegs).toEqual([]);
    expect(o.stopLossLegs).toEqual([]);
  });

  it("单 TP + 单 SL：各组各一条，互不混入对方 kind", () => {
    const o = makeOrder({ attachedTpslLegs: [TP_LEG, SL_LEG] });
    expect(o.takeProfitLegs).toHaveLength(1);
    expect(o.takeProfitLegs[0]?.triggerPrice.toFixed()).toBe("2000");
    expect(o.stopLossLegs).toHaveLength(1);
    expect(o.stopLossLegs[0]?.triggerPrice.toFixed()).toBe("1600");
  });

  it("分批 TP（同 kind 两条）：takeProfitLegs 长度 2，stopLossLegs 仍空", () => {
    const o = makeOrder({ attachedTpslLegs: [TP_LEG, TP_LEG] });
    expect(o.takeProfitLegs).toHaveLength(2);
    expect(o.stopLossLegs).toEqual([]);
  });

  describe("attachedTpslComposition（随单腿组合判据）", () => {
    it.each([
      { label: "无腿", legs: [], expected: null },
      { label: "TP + SL", legs: [TP_LEG, SL_LEG], expected: "tpAndSl" },
      { label: "仅 TP", legs: [TP_LEG], expected: "tpOnly" },
      { label: "仅 SL", legs: [SL_LEG], expected: "slOnly" },
      { label: "分批 TP 仍是仅 TP", legs: [TP_LEG, TP_LEG], expected: "tpOnly" },
    ])("$label → $expected", ({ legs, expected }) => {
      expect(makeOrder({ attachedTpslLegs: legs }).attachedTpslComposition).toBe(expected);
    });
  });
});

describe("Order — executionPrice / orderValue（挂单展示价格与名义价值）", () => {
  it("limitPrice × originalSize（BigNumber 精度）", () => {
    const o = makeOrder({ limitPrice: "2000", size: "0.1", originalSize: "0.1" });
    expect(o.orderValue?.toFixed()).toBe("200");
  });

  it("部分成交按原始量算，不随剩余量递减（对齐 HL origSz 口径）", () => {
    const o = makeOrder({ limitPrice: "2435.6", size: "0.2327", originalSize: "0.5" });
    expect(o.orderValue?.toFixed()).toBe("1217.8");
  });

  it("不丢精度（0.1 × 0.2）", () => {
    const o = makeOrder({ limitPrice: "0.1", size: "0.2", originalSize: "0.2" });
    expect(o.orderValue?.toFixed()).toBe("0.02");
  });

  it.each(["Take Profit Market", "Take Profit Limit", "Stop Market", "Stop Limit"])(
    "%s 整仓 TP/SL 的零 size 是 Close Position，不产生订单价值",
    (orderType) => {
      const o = makeOrder({
        orderType,
        triggerCondition: "Price above 2500",
        triggerPrice: "2500",
        limitPrice: "2300",
        size: "0",
        originalSize: "0",
        reduceOnly: true,
        isPositionTpsl: true,
      });

      expect(o.closesEntirePosition).toBe(true);
      expect(o.orderValue).toBeUndefined();
    },
  );

  it.each([
    ["Stop Market", "buy"],
    ["Stop Market", "sell"],
    ["Take Profit Market", "buy"],
    ["Take Profit Market", "sell"],
  ] as const)(
    "%s %s fixed-size 挂单发布 Market 语义，不从保护价派生订单价值",
    (orderType, side) => {
      const o = makeOrder({
        orderType,
        side,
        triggerCondition: "Price above 2500",
        triggerPrice: "2500",
        limitPrice: "2300",
        size: "0.2",
        originalSize: "0.2",
        reduceOnly: true,
        isPositionTpsl: false,
      });

      expect(o.closesEntirePosition).toBe(false);
      expect(o.executionPrice).toEqual({ kind: "market" });
      expect(o.orderValue).toBeUndefined();
    },
  );

  it.each(["Stop Limit", "Take Profit Limit"])(
    "%s 发布真实 limit price 并继续派生订单价值",
    (orderType) => {
      const o = makeOrder({
        orderType,
        triggerCondition: "Price above 2500",
        triggerPrice: "2500",
        limitPrice: "2490",
        size: "0.2",
        originalSize: "0.2",
      });

      expect(o.executionPrice.kind).toBe("limit");
      if (o.executionPrice.kind === "limit") {
        expect(o.executionPrice.value.toFixed()).toBe("2490");
      }
      expect(o.orderValue?.toFixed()).toBe("498");
    },
  );

  it("普通历史订单成交后 size=0 不误判为 Close Position", () => {
    const o = makeOrder({
      orderType: "Limit",
      size: "0",
      originalSize: "0.2",
    });

    expect(o.closesEntirePosition).toBe(false);
    expect(o.orderValue?.toFixed()).toBe("462.2");
    expect(o.filledSize.toFixed()).toBe("0.2");
  });
});

describe("Order — orderValueSortKey（Order Value 列排序用名义额，SIGLA-1240）", () => {
  it("普通 limit 单与 orderValue 同值", () => {
    const o = makeOrder({ limitPrice: "2000", size: "0.1", originalSize: "0.1" });
    expect(o.orderValueSortKey.toFixed()).toBe("200");
    expect(o.orderValueSortKey.toFixed()).toBe(o.orderValue?.toFixed());
  });

  it("触发市价单（展示 Market，orderValue 为 undefined）仍按 limitPx（滑点保护价）× origSz 参与排序", () => {
    const o = makeOrder({
      orderType: "Stop Market",
      triggerCondition: "Price above 2500",
      triggerPrice: "2500",
      limitPrice: "2300",
      size: "0.2",
      originalSize: "0.2",
      reduceOnly: true,
      isPositionTpsl: false,
    });

    expect(o.executionPrice).toEqual({ kind: "market" });
    expect(o.orderValue).toBeUndefined();
    expect(o.orderValueSortKey.toFixed()).toBe("460");
  });

  it("整仓 TP/SL（展示 --，orderValue 为 undefined）因 origSz=0 排序值恒为 0", () => {
    const o = makeOrder({
      orderType: "Take Profit Market",
      triggerCondition: "Price above 2500",
      triggerPrice: "2500",
      limitPrice: "2300",
      size: "0",
      originalSize: "0",
      reduceOnly: true,
      isPositionTpsl: true,
    });

    expect(o.closesEntirePosition).toBe(true);
    expect(o.orderValue).toBeUndefined();
    expect(o.orderValueSortKey.toFixed()).toBe("0");
  });
});

/**
 * SIGLA-373：trailing 的读回形态取自 `.scratch/hl-trailing-stop/FINDINGS.md` §4。
 * 官方表格 Type 列显示 `Trailing Stop`，wire 的 `orderType` 是 `Trailing Stop Market`——
 * 两者不同，读模型只认后者。
 */
describe("Order — Trailing Stop 读模型（FINDINGS §4）", () => {
  it("字面量恒为 Trailing Stop Market（不是 Trailing Stop）", () => {
    expect(TRAILING_STOP_ORDER_TYPE).toBe("Trailing Stop Market");
    expect(isTrailingStopOrderType("Trailing Stop Market")).toBe(true);
    expect(isTrailingStopOrderType("Trailing Stop")).toBe(false);
  });

  function trailingOrder(overrides: Partial<OrderFields> = {}): Order {
    return makeOrder({
      orderType: TRAILING_STOP_ORDER_TYPE,
      triggerCondition: "Activation immediate, retracement 20%, best 2418.9",
      triggerPrice: "2902.68",
      limitPrice: "3192.9",
      tif: null,
      isPositionTpsl: false,
      ...overrides,
    });
  }

  it("是触发单、无用户限价（只有 Market 一种，没有 Trailing Stop Limit）", () => {
    const o = trailingOrder();
    expect(o.isTrigger).toBe(true);
    expect(o.hasLimitPrice).toBe(false);
    expect(o.executionPrice).toEqual({ kind: "market" });
    expect(o.displayPrice.toFixed()).toBe("2902.68");
  });

  it("isTrailingStop：只有协议字面量 Trailing Stop Market 判真，其余订单类型判假", () => {
    expect(trailingOrder().isTrailingStop).toBe(true);
    expect(
      makeOrder({ orderType: "Stop Market", triggerCondition: "Price below 1900" }).isTrailingStop,
    ).toBe(false);
    expect(makeOrder().isTrailingStop).toBe(false);
  });

  it("reduce-only 的 trailing 不是持仓 TP/SL 腿（含 Stop 字样但不进持仓 TP/SL 摘要）", () => {
    expect(trailingOrder({ reduceOnly: true }).isPositionTpslOrder).toBe(false);
    // 对照组：同样 reduce-only 的真 Stop Market 仍判为持仓 TP/SL。
    expect(
      makeOrder({
        orderType: "Stop Market",
        triggerCondition: "Price below 1900",
        reduceOnly: true,
        tif: null,
      }).isPositionTpslOrder,
    ).toBe(true);
  });

  it("trailingStopTriggerCondition：已激活态取回撤% + best（tooltip 用），主展示价另由 triggerPrice 承载", () => {
    const parsed = trailingOrder().trailingStopTriggerCondition;
    expect(parsed?.state).toBe("active");
    if (parsed?.state === "active") {
      expect(parsed.retracementPercent.toFixed()).toBe("20");
      expect(parsed.bestPrice.toFixed()).toBe("2418.9");
    }
  });

  it("trailingStopTriggerCondition：未激活态取 activation 价与回撤%", () => {
    const parsed = trailingOrder({
      triggerCondition: "Activation above 2800, retracement 10%, best waiting",
      triggerPrice: "0",
    }).trailingStopTriggerCondition;
    expect(parsed?.state).toBe("pending");
    if (parsed?.state === "pending") {
      expect(parsed.activationPrice.toFixed()).toBe("2800");
      expect(parsed.retracementPercent.toFixed()).toBe("10");
    }
  });

  it("非 trailing stop 的普通触发单 → null（不误解析 Price below/above 文案）", () => {
    const o = makeOrder({
      orderType: "Stop Market",
      triggerCondition: "Price below 1900",
      triggerPrice: "1900",
      tif: null,
    });
    expect(o.trailingStopTriggerCondition).toBeNull();
  });
});

describe("Order — isChaseLeg（SIGLA-1316：按 cloid 解码判，wire orderType 恒 Limit）", () => {
  it("cloid 能解出 Chase 元数据 → true", () => {
    const startedAt = Date.UTC(2026, 0, 2);
    const cloid = encodeChaseCloid({
      startedAt,
      nonce: 1,
      totalSize: "1.5",
      szDecimals: 4,
      reduceOnly: false,
      legIndex: 0,
    });
    const o = makeOrder({ orderType: "Limit", cloid, timestamp: startedAt + 5_000 });
    expect(o.isChaseLeg).toBe(true);
  });

  it("无 cloid → false", () => {
    expect(makeOrder({ orderType: "Limit" }).isChaseLeg).toBe(false);
  });

  it("普通限价单的 cloid 解不出 Chase 元数据 → false", () => {
    const o = makeOrder({
      orderType: "Limit",
      cloid: "0x00000000000000000000000000000001",
    });
    expect(o.isChaseLeg).toBe(false);
  });
});

describe("Order — 金融值 NaN/空串守卫", () => {
  it("空串 → 0（不污染成 NaN）", () => {
    const o = makeOrder({ limitPrice: "", size: "", originalSize: "" });
    expect(o.limitPrice.toFixed()).toBe("0");
    expect(o.size.toFixed()).toBe("0");
    expect(o.originalSize.toFixed()).toBe("0");
  });

  it("非法字串 → 0", () => {
    const o = makeOrder({ limitPrice: "abc" });
    expect(o.limitPrice.toFixed()).toBe("0");
  });
});

describe("orderFromOpenOrder mapper", () => {
  function rawOrder(overrides: Partial<OpenOrder> = {}): OpenOrder {
    return {
      oid: 999,
      coin: "BTC",
      side: "sell",
      limitPx: "74000",
      sz: "0.2",
      origSz: "0.5",
      timestamp: 1_700_000_000_000,
      reduceOnly: true,
      orderType: "Limit",
      triggerCondition: "N/A",
      triggerPx: "0",
      tif: "Gtc",
      isPositionTpsl: false,
      attachedTpslLegs: [],
      ...overrides,
    };
  }

  it("全字段映射（HL 字段名 → 读模型语言）", () => {
    const o = orderFromOpenOrder(rawOrder());
    expect(o.oid).toBe(999);
    expect(o.coin).toBe("BTC");
    expect(o.side).toBe("sell");
    expect(o.limitPrice.toFixed()).toBe("74000");
    expect(o.size.toFixed()).toBe("0.2");
    expect(o.originalSize.toFixed()).toBe("0.5");
    expect(o.filledSize.toFixed()).toBe("0.3");
    expect(o.timestamp).toBe(1_700_000_000_000);
    expect(o.reduceOnly).toBe(true);
  });

  it("orderType / triggerCondition / triggerPx 透传", () => {
    const o = orderFromOpenOrder(
      rawOrder({
        orderType: "Stop Market",
        triggerCondition: "Price above 75000",
        triggerPx: "75000",
      }),
    );
    expect(o.orderType).toBe("Stop Market");
    expect(o.triggerCondition).toBe("Price above 75000");
    expect(o.triggerPrice.toFixed()).toBe("75000");
  });

  it("tif / isPositionTpsl 透传", () => {
    const o = orderFromOpenOrder(rawOrder({ tif: "Alo", isPositionTpsl: true }));

    expect(o.tif).toBe("Alo");
    expect(o.isPositionTpsl).toBe(true);
  });

  it("displayPrice：触发单用 triggerPx（非 limitPx 的滑点保护价）", () => {
    // 卖出 TP/SL 市价触发单：HL limitPx 是远低于触发价的滑点护栏，triggerPx 才是触发价。
    const o = orderFromOpenOrder(
      rawOrder({
        orderType: "Take Profit Market",
        triggerCondition: "Price above 1700",
        limitPx: "1564",
        triggerPx: "1700",
      }),
    );
    expect(o.isTrigger).toBe(true);
    expect(o.displayPrice.toFixed()).toBe("1700");
  });

  it("displayPrice：普通单用 limitPx", () => {
    const o = orderFromOpenOrder(rawOrder({ limitPx: "74000", triggerCondition: "N/A" }));
    expect(o.isTrigger).toBe(false);
    expect(o.displayPrice.toFixed()).toBe("74000");
  });

  it("cloid 透传（存在）", () => {
    const o = orderFromOpenOrder(rawOrder({ cloid: "0xabc" }));
    expect(o.cloid).toBe("0xabc");
  });

  it("无 cloid → undefined", () => {
    expect(orderFromOpenOrder(rawOrder()).cloid).toBeUndefined();
  });

  it("attached TP/SL 双腿完整投影并按 TP → SL 稳定排序", () => {
    const o = orderFromOpenOrder(
      rawOrder({
        attachedTpslLegs: [
          {
            orderType: "Stop Market",
            triggerCondition: "Price below 1600",
            triggerPx: "1600",
            limitPx: "1440",
            sz: "0.01",
          },
          {
            orderType: "Take Profit Limit",
            triggerCondition: "Price above 2000",
            triggerPx: "2000",
            limitPx: "1995",
            sz: "0.01",
          },
        ],
      }),
    );

    expect(o.hasAttachedTpsl).toBe(true);
    expect(o.attachedTpslLegs.map((leg) => leg.kind)).toEqual(["takeProfit", "stopLoss"]);
    expect(o.attachedTpslLegs[0]).toMatchObject({ execution: "limit" });
    expect(o.attachedTpslLegs[0]?.triggerPrice.toFixed()).toBe("2000");
    expect(o.attachedTpslLegs[0]?.limitPrice.toFixed()).toBe("1995");
    expect(o.attachedTpslLegs[0]?.size.toFixed()).toBe("0.01");
    expect(o.attachedTpslLegs[1]).toMatchObject({ execution: "market" });
  });

  it("attached TP/SL 缺失或为空时统一投影为空", () => {
    expect(orderFromOpenOrder(rawOrder()).attachedTpslLegs).toEqual([]);
    expect(orderFromOpenOrder(rawOrder({ attachedTpslLegs: [] })).hasAttachedTpsl).toBe(false);
  });

  it("attached TP/SL 单腿只投影该腿", () => {
    const o = orderFromOpenOrder(
      rawOrder({
        attachedTpslLegs: [
          {
            orderType: "Stop Market",
            triggerCondition: "Price below 1600",
            triggerPx: "1600",
            limitPx: "1440",
            sz: "0.01",
          },
        ],
      }),
    );

    expect(o.attachedTpslLegs).toHaveLength(1);
    expect(o.attachedTpslLegs[0]).toMatchObject({ kind: "stopLoss", execution: "market" });
  });
});
