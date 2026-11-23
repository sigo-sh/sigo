import { describe, expect, it } from "vitest";

import { isOutcomeDetailRoute, marketRouteTarget } from "./marketRouteTarget";

describe("marketRouteTarget —— market/[...coin] 参数分类", () => {
  it("catch-all 段数组按 / 拼回定位串", () => {
    expect(marketRouteTarget(["USDT", "USDC"])).toEqual({ kind: "spot", locator: "USDT/USDC" });
  });

  it("缺参数按空串（perp 中转）处理", () => {
    expect(marketRouteTarget(undefined).kind).toBe("perp");
  });
});

describe("isOutcomeDetailRoute —— 根 Stack 转场分档", () => {
  it.each([
    ["outcome slug（Browse 卡片 push）", { coin: ["btc-above-84888-yes-oct-05-0600"] }, true],
    ["raw outcome coin（通知）", { coin: "#103950" }, true],
    ["perp 中转", { coin: ["BTC"] }, false],
    ["spot 中转", { coin: ["USDT", "USDC"] }, false],
    ["无参数", undefined, false],
  ] as const)("%s → %s", (_case, params, expected) => {
    expect(isOutcomeDetailRoute(params)).toBe(expected);
  });
});
