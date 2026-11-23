import { describe, expect, it } from "vitest";

import {
  isFunctionalTab,
  needsLimitPrice,
  needsTriggerPrice,
  triggerDirectionValid,
  triggerSpec,
} from "./orderDraftSelectors";

describe("isFunctionalTab —— 全 8 tab 已接写路径", () => {
  it("4 个条件单全放行", () => {
    expect(isFunctionalTab("stopLimit")).toBe(true);
    expect(isFunctionalTab("stopMarket")).toBe(true);
    expect(isFunctionalTab("takeLimit")).toBe(true);
    expect(isFunctionalTab("takeMarket")).toBe(true);
  });
  it("limit/market/twap/scale 维持放行", () => {
    expect(isFunctionalTab("limit")).toBe(true);
    expect(isFunctionalTab("market")).toBe(true);
    expect(isFunctionalTab("twap")).toBe(true);
    expect(isFunctionalTab("scale")).toBe(true);
  });
});

describe("条件渲染 —— 限价类需触发价+限价，市价类仅触发价", () => {
  it("limit 类（stop/take Limit）：触发价 + 限价同真", () => {
    expect(needsTriggerPrice("stopLimit")).toBe(true);
    expect(needsLimitPrice("stopLimit")).toBe(true);
    expect(needsTriggerPrice("takeLimit")).toBe(true);
    expect(needsLimitPrice("takeLimit")).toBe(true);
  });
  it("market 类（stop/take Market）：仅触发价、无限价", () => {
    expect(needsTriggerPrice("stopMarket")).toBe(true);
    expect(needsLimitPrice("stopMarket")).toBe(false);
    expect(needsTriggerPrice("takeMarket")).toBe(true);
    expect(needsLimitPrice("takeMarket")).toBe(false);
  });
});

describe("triggerSpec —— tab → (tpsl, isMarket) 笛卡尔积", () => {
  it("stop → sl / take → tp；Market → isMarket:true", () => {
    expect(triggerSpec("stopLimit")).toEqual({ tpsl: "sl", isMarket: false });
    expect(triggerSpec("stopMarket")).toEqual({ tpsl: "sl", isMarket: true });
    expect(triggerSpec("takeLimit")).toEqual({ tpsl: "tp", isMarket: false });
    expect(triggerSpec("takeMarket")).toEqual({ tpsl: "tp", isMarket: true });
  });
  it("非 trigger tab → null", () => {
    expect(triggerSpec("limit")).toBeNull();
    expect(triggerSpec("market")).toBeNull();
    expect(triggerSpec("twap")).toBeNull();
  });
});

describe("triggerDirectionValid —— stop 追势 per-side 硬拦", () => {
  // mark = 1700
  it("stop buy：触发价 > mark 合法、< mark 非法", () => {
    expect(triggerDirectionValid("stopLimit", "buy", "1800", "1700")).toBe(true);
    expect(triggerDirectionValid("stopLimit", "buy", "1600", "1700")).toBe(false);
  });
  it("stop sell：触发价 < mark 合法、> mark 非法", () => {
    expect(triggerDirectionValid("stopLimit", "sell", "1600", "1700")).toBe(true);
    expect(triggerDirectionValid("stopLimit", "sell", "1800", "1700")).toBe(false);
  });
  it("正常输入恰一侧合法（互斥）：触发价 1800 > mark → 只 buy 亮", () => {
    expect(triggerDirectionValid("stopLimit", "buy", "1800", "1700")).toBe(true);
    expect(triggerDirectionValid("stopLimit", "sell", "1800", "1700")).toBe(false);
  });
});

describe("triggerDirectionValid —— take 逆势（与 stop 相反）", () => {
  // mark = 1700
  it("take buy：触发价 < mark 合法、> mark 非法", () => {
    expect(triggerDirectionValid("takeLimit", "buy", "1600", "1700")).toBe(true);
    expect(triggerDirectionValid("takeLimit", "buy", "1800", "1700")).toBe(false);
  });
  it("take sell：触发价 > mark 合法、< mark 非法", () => {
    expect(triggerDirectionValid("takeMarket", "sell", "1800", "1700")).toBe(true);
    expect(triggerDirectionValid("takeMarket", "sell", "1600", "1700")).toBe(false);
  });
  it("同触发价同 side，stop 与 take 结论相反（追势 vs 逆势）", () => {
    // 触发价 1800 > mark：stop buy 合法、take buy 非法
    expect(triggerDirectionValid("stopLimit", "buy", "1800", "1700")).toBe(true);
    expect(triggerDirectionValid("takeLimit", "buy", "1800", "1700")).toBe(false);
  });
});

describe("triggerDirectionValid —— degrade（不拦，交服务端）", () => {
  it("非 trigger tab 恒 true（gate no-op）", () => {
    expect(triggerDirectionValid("limit", "buy", "1600", "1700")).toBe(true);
    expect(triggerDirectionValid("market", "sell", "1800", "1700")).toBe(true);
  });
  it("mark 缺失 → 不拦", () => {
    expect(triggerDirectionValid("stopLimit", "buy", "1600", undefined)).toBe(true);
  });
  it("触发价空/非正 → 不拦", () => {
    expect(triggerDirectionValid("stopLimit", "buy", "", "1700")).toBe(true);
    expect(triggerDirectionValid("stopLimit", "buy", "0", "1700")).toBe(true);
  });
});
