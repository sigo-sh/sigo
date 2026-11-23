import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { type OrderFields, type PositionFields, type PositionMarginView } from "@sigla/perps";
import { encodeChaseCloid, Order, PerpMarket, Position } from "@sigla/perps/testing";

import {
  toChartOrderLinePendingLabel,
  toChartOrderLines,
  toChartPositionLine,
} from "./chartOverlaySelectors";

const ETH = new PerpMarket({
  coin: "ETH",
  assetIndex: 4,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
});

function position(overrides: Partial<PositionFields> = {}): Position {
  return new Position({
    coin: "ETH",
    signedSize: "0.35",
    entryPrice: "1675.3",
    leverage: 20,
    marginMode: "cross",
    liquidationPrice: null,
    ...overrides,
  });
}

function view(overrides: Partial<PositionMarginView> = {}): PositionMarginView {
  return {
    notional: undefined as never,
    initialMargin: undefined as never,
    maintenanceMargin: undefined as never,
    marginRatio: undefined as never,
    unrealizedPnL: new BigNumber(0),
    returnOnEquity: undefined as never,
    liquidationPrice: null,
    ...overrides,
  };
}

function positionLine(
  positionOverrides: Partial<PositionFields> = {},
  viewOverrides: Partial<PositionMarginView> = {},
) {
  return toChartPositionLine({
    position: position(positionOverrides),
    view: view(viewOverrides),
    market: ETH,
    referencePrice: "1904.7",
  });
}

describe("toChartPositionLine", () => {
  it("long 持仓 → tone:'long' + 格式化的 price/qty", () => {
    const line = positionLine({ signedSize: "0.5929" });

    expect(line).toMatchObject({
      tone: "long",
      price: ETH.formatOfficialPrice("1675.3"),
      qty: "0.5929",
    });
  });

  it("亏损 → pnlText 'PNL -$X' + pnlTone:'loss'", () => {
    const line = positionLine({}, { unrealizedPnL: new BigNumber("-2.75") });

    expect(line).toMatchObject({ pnlText: "PNL -$2.75", pnlTone: "loss" });
  });

  it("盈利 → pnlText 'PNL $X'（正数不带 +）+ pnlTone:'profit'", () => {
    const line = positionLine({}, { unrealizedPnL: new BigNumber("1135.755") });

    // SIGLA-736：镜像门内建千分位（ADR-0132 决策 4），`xxxFormatted` 孪生已删。
    expect(line).toMatchObject({ pnlText: "PNL $1,135.76", pnlTone: "profit" });
  });

  it("short 持仓（signedSize 为负）→ tone:'short'", () => {
    const line = positionLine({ signedSize: "-0.35" });

    expect(line?.tone).toBe("short");
  });

  it("flat（signedSize=0）→ null（无持仓线）", () => {
    const line = positionLine({ signedSize: "0" });

    expect(line).toBeNull();
  });

  it("view.liquidationPrice 有值 → 格式化进 liquidationPrice", () => {
    const line = positionLine(
      { entryPrice: "1904.96" },
      { liquidationPrice: new BigNumber("1868.7789075489") },
    );

    expect(line).toMatchObject({ price: "1905.0", liquidationPrice: "1868.8" });
  });

  it("view.liquidationPrice 为 null → liquidationPrice 字段缺省", () => {
    const line = positionLine({}, { liquidationPrice: null });

    expect(line?.liquidationPrice).toBeUndefined();
  });
});

function order(overrides: Partial<OrderFields> = {}): Order {
  return new Order({
    oid: 1,
    coin: "ETH",
    side: "buy",
    limitPrice: "1600",
    size: "0.5",
    originalSize: "0.5",
    timestamp: 1,
    reduceOnly: false,
    orderType: "Limit",
    triggerCondition: "N/A",
    triggerPrice: "0",
    tif: "Gtc",
    isPositionTpsl: false,
    ...overrides,
  });
}

describe("toChartOrderLines", () => {
  it("买入限价单 → 价格保留 market 精度、数量补齐 szDecimals 且不带单位", () => {
    const lines = toChartOrderLines({
      orders: [order({ oid: 42, limitPrice: "1885", size: "0.01" })],
      coin: "ETH",
      market: ETH,
      referencePrice: "1904.7",
    });

    expect(lines).toEqual([
      {
        id: "42",
        price: "1885.0",
        qty: "0.0100",
        label: "Limit 1,885.0 N/A",
        tone: "buy",
        editable: false,
        cancellable: false,
      },
    ]);
  });

  // SIGLA-373 testnet 实测：带 activationPx 的 Trailing Stop 未激活时 HL 回 `triggerPx: "0.0"`，
  // 它在图上没有位置——照画就是钉在纵轴 0 的一条线。
  it("未激活的 Trailing Stop（triggerPx 0）不上图", () => {
    const lines = toChartOrderLines({
      orders: [
        order({
          oid: 77,
          side: "sell",
          orderType: "Trailing Stop Market",
          triggerCondition: "Activation above 2600, retracement 300, best waiting",
          triggerPrice: "0.0",
          limitPrice: "2070.1",
          tif: null,
        }),
      ],
      coin: "ETH",
      market: ETH,
    });

    expect(lines).toEqual([]);
  });

  it("已激活的 Trailing Stop 按 triggerPx 定位，且标签不冒充 SL", () => {
    const [line] = toChartOrderLines({
      orders: [
        order({
          oid: 78,
          orderType: "Trailing Stop Market",
          triggerCondition: "Activation immediate, retracement 20%, best 2444.4",
          triggerPrice: "2933.28",
          limitPrice: "3226.6",
          tif: null,
        }),
      ],
      coin: "ETH",
      market: ETH,
    });

    // triggerPx 2933.28 落在半位之上：图表读数是只读镜像，按官方口径 HALF_UP → 2933.3（ADR-0134 门 1；
    // 迁移前 FLOOR 印 2933.2，与官方差一分）。
    expect(line?.price).toBe("2933.3");
    expect(line?.label).toContain("Trailing");
    expect(line?.label).not.toContain("SL ");
  });

  it("命令层接入前显式输出只读交互状态", () => {
    const [line] = toChartOrderLines({ orders: [order({ oid: 42 })], coin: "ETH", market: ETH });

    expect(line).toMatchObject({ editable: false, cancellable: false });
  });

  it("交易门控就绪且无 pending → 挂单线可拖动和撤单", () => {
    const [line] = toChartOrderLines({
      orders: [order({ oid: 42 })],
      coin: "ETH",
      market: ETH,
      interactivity: { canAttempt: true },
    });

    expect(line).toMatchObject({ editable: true, cancellable: true });
  });

  it("Chase 腿（按 cloid 解码判）只保留 Cancel，拖线改单关闭（SIGLA-1316）", () => {
    const startedAt = Date.UTC(2026, 0, 2);
    const cloid = encodeChaseCloid({
      startedAt,
      nonce: 1,
      totalSize: "0.5",
      szDecimals: ETH.szDecimals,
      reduceOnly: false,
      legIndex: 0,
    });
    const [line] = toChartOrderLines({
      orders: [order({ oid: 42, cloid, timestamp: startedAt + 1_000 })],
      coin: "ETH",
      market: ETH,
      interactivity: { canAttempt: true },
    });

    expect(line).toMatchObject({ editable: false, cancellable: true });
  });

  it("当前 oid 正在改单或撤单 → 禁用该线重复操作", () => {
    const [modifyPending] = toChartOrderLines({
      orders: [order({ oid: 42 })],
      coin: "ETH",
      market: ETH,
      interactivity: { canAttempt: true, pendingModifyOid: 42 },
    });
    const [cancelPending] = toChartOrderLines({
      orders: [order({ oid: 42 })],
      coin: "ETH",
      market: ETH,
      interactivity: { canAttempt: true, pendingCancelOid: 42 },
    });

    expect(modifyPending).toMatchObject({ editable: false, cancellable: false });
    expect(cancelPending).toMatchObject({ editable: false, cancellable: false });
  });

  it("卖出单 → tone:'sell'", () => {
    const [line] = toChartOrderLines({
      orders: [order({ side: "sell" })],
      coin: "ETH",
      market: ETH,
    });
    expect(line).toMatchObject({ tone: "sell" });
  });

  it("TP 触发单（orderType 含 Take Profit、above→>）→ label 'TP Price > 1700'、line 画在 triggerPx", () => {
    const [line] = toChartOrderLines({
      orders: [
        // 卖出 TP 市价单：limitPx 是滑点护栏（远低于触发价），line 须画在 triggerPx=1700。
        order({
          side: "sell",
          reduceOnly: true,
          orderType: "Take Profit Market",
          triggerCondition: "Price above 1700",
          limitPrice: "1564",
          triggerPrice: "1700",
        }),
      ],
      coin: "ETH",
      market: ETH,
    });
    expect(line?.label).toBe("TP Price > 1700");
    expect(line?.price).toBe(ETH.formatOfficialPrice("1700"));
  });

  it("SL 触发单（其余触发单归 SL、below→<）→ label 'SL Price < 1650'、line 画在 triggerPx", () => {
    const [line] = toChartOrderLines({
      orders: [
        order({
          side: "sell",
          reduceOnly: true,
          orderType: "Stop Market",
          triggerCondition: "Price below 1650",
          limitPrice: "1518",
          triggerPrice: "1650",
        }),
      ],
      coin: "ETH",
      market: ETH,
    });
    expect(line?.label).toBe("SL Price < 1650");
    expect(line?.price).toBe(ETH.formatOfficialPrice("1650"));
  });

  it("整仓 TP/SL 触发单 size='0' + 有持仓 → qty 回填持仓 size（对齐 HL）", () => {
    const [line] = toChartOrderLines({
      orders: [
        order({
          reduceOnly: true,
          size: "0",
          orderType: "Stop Market",
          triggerCondition: "Below 1500",
        }),
      ],
      coin: "ETH",
      market: ETH,
      referencePrice: "1904.7",
      positionSize: new BigNumber("0.5"),
    });
    expect(line?.qty).toBe("0.5000");
  });

  it("整仓 TP/SL 触发单 size='0' + 无持仓 → 不抛错、qty 空串（formatSize 对 0 会抛）", () => {
    const run = () =>
      toChartOrderLines({
        orders: [
          order({
            reduceOnly: true,
            size: "0",
            orderType: "Stop Market",
            triggerCondition: "Below 1500",
          }),
        ],
        coin: "ETH",
        market: ETH,
      });
    expect(run).not.toThrow();
    expect(run()[0]?.qty).toBe("");
  });

  it("非当前 coin 的单丢弃；空 → []", () => {
    const lines = toChartOrderLines({
      orders: [order({ oid: 1, coin: "ETH" }), order({ oid: 2, coin: "BTC" })],
      coin: "ETH",
      market: ETH,
    });
    expect(lines.map((l) => l.id)).toEqual(["1"]);
    expect(toChartOrderLines({ orders: [], coin: "ETH", market: ETH })).toEqual([]);
  });
});

describe("toChartOrderLinePendingLabel", () => {
  it("TP/SL pending 标签只保留类型与目标价", () => {
    expect(
      toChartOrderLinePendingLabel(
        order({ orderType: "Take Profit Market", triggerCondition: "Price above 1700" }),
        ETH,
        "1800",
        "1904.7",
      ),
    ).toBe("TP 1,800.0");
    expect(
      toChartOrderLinePendingLabel(
        order({ orderType: "Stop Market", triggerCondition: "Price below 1600" }),
        ETH,
        "1500",
        "1904.7",
      ),
    ).toBe("SL 1,500.0");
  });

  it("普通挂单 pending 标签保留订单类型与目标价", () => {
    expect(toChartOrderLinePendingLabel(order(), ETH, "1800", "1904.7")).toBe("Limit 1,800.0");
  });
});
