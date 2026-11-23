// @vitest-environment jsdom
/**
 * usePositionTpslDraft —— 持仓 TP/SL 草稿 hook 接线（业务规则本体在纯函数、已各自单测；本测只验 wiring）：
 * 1. 无现有单 → 空腿 + ready=false（missingLeg）
 * 2. setTriggerPrice → 腿 enabled + triggerPrice 落位 + ready 反映
 * 3. 从现有整仓单预填（wholePositionTpslDraftFromOrders 接线）
 * 4. setRoe/setUnit → 经内核换算回填触发价 + 单位切换
 */
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Order, type OrderFields } from "../../../domain/entities/Order";
import { PerpMarket } from "../../../domain/entities/PerpMarket";
import { Position } from "../../../domain/entities/Position";
import { usePositionTpslDraft } from "./usePositionTpslDraft";

const market = new PerpMarket({
  coin: "BTC",
  assetIndex: 0,
  szDecimals: 3,
  maxLeverage: 10,
  onlyIsolated: false,
  isDelisted: false,
});
// long |持仓|=2、entry 50000、10×
const position = new Position({
  coin: "BTC",
  signedSize: "2",
  entryPrice: "50000",
  leverage: 10,
  marginMode: "isolated",
});
const markPrice = "50000";

function wholeSlOrder(overrides: Partial<OrderFields> = {}): Order {
  return new Order({
    oid: 1,
    coin: "BTC",
    side: "sell",
    limitPrice: "45000",
    size: "0",
    originalSize: "0",
    timestamp: 1,
    reduceOnly: true,
    orderType: "Stop Market",
    triggerCondition: "Price below 45000",
    triggerPrice: "45000",
    tif: null,
    isPositionTpsl: true,
    ...overrides,
  });
}

function draftHook(existingOrders: ReadonlyArray<Order> = []) {
  return renderHook(() => usePositionTpslDraft({ position, market, markPrice, existingOrders }));
}

describe("usePositionTpslDraft", () => {
  it("无现有单 → 空腿 + ready=false（missingLeg）", () => {
    const { result } = draftHook();
    expect(result.current.tp.leg.enabled).toBe(false);
    expect(result.current.sl.leg.enabled).toBe(false);
    expect(result.current.ready).toBe(false);
    expect(result.current.assessment.blockers).toContain("missingLeg");
  });

  it("setTriggerPrice(tp) → 腿 enabled + 落位 + ready", () => {
    const { result } = draftHook();
    // long TP 触发价须在 mark 之上，否则立即成交
    act(() => result.current.tp.setTriggerPrice("60000"));
    expect(result.current.tp.leg.enabled).toBe(true);
    expect(result.current.tp.leg.triggerPrice).toBe("60000");
    expect(result.current.ready).toBe(true);
  });

  it("触发价 / 限价键入门：非法串草稿不变，合法前缀放行（BTC szDecimals=3 ⇒ 2 位小数）", () => {
    const { result } = draftHook();
    act(() => result.current.tp.setTriggerPrice("600.12"));
    expect(result.current.tp.leg.triggerPrice).toBe("600.12");
    for (const invalid of ["600.123", "abc", "-1", "1.2.3"]) {
      act(() => result.current.tp.setTriggerPrice(invalid));
      expect(result.current.tp.leg.triggerPrice).toBe("600.12");
    }
    act(() => result.current.tp.setTriggerPrice(""));
    expect(result.current.tp.leg.triggerPrice).toBe("");
    expect(result.current.tp.leg.enabled).toBe(false);

    act(() => result.current.sl.setLimitPrice("100.5"));
    expect(result.current.sl.leg.limitPrice).toBe("100.5");
    act(() => result.current.sl.setLimitPrice("100.555"));
    expect(result.current.sl.leg.limitPrice).toBe("100.5");
  });

  it("从现有整仓 SL 单预填", () => {
    const { result } = draftHook([wholeSlOrder()]);
    expect(result.current.sl.leg.enabled).toBe(true);
    expect(result.current.sl.leg.triggerPrice).toBe("45000");
    expect(result.current.tp.leg.enabled).toBe(false);
  });

  it("setRoe(tp) → 经内核换算回填非空触发价", () => {
    const { result } = draftHook();
    act(() => result.current.tp.setRoe(50));
    expect(result.current.tp.leg.enabled).toBe(true);
    expect(result.current.tp.leg.triggerPrice).not.toBe("");
  });

  it("setUnit 切换 amount 单位", () => {
    const { result } = draftHook();
    expect(result.current.tp.unit).toBe("%");
    act(() => result.current.tp.setUnit("$"));
    expect(result.current.tp.unit).toBe("$");
  });
});
