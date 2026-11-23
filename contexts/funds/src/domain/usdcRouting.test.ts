import { describe, expect, it } from "vitest";

import { defaultUsdcRouting, resolveUsdcRouting } from "./usdcRouting";

describe("resolveUsdcRouting", () => {
  it("testnet 门开：wire 给 cctp 时按方向各自落 cctp", () => {
    const routing = resolveUsdcRouting(
      { depositRoute: "cctp", withdrawalRoute: "cctp" },
      /* cctpFundingEnabled */ true,
    );
    expect(routing).toEqual({ depositRouteId: "cctp", withdrawalRouteId: "cctp" });
  });

  it("两方向可以不同（mainnet 实测 deposit=cctp、withdraw=bridge 的形状）", () => {
    const routing = resolveUsdcRouting({ depositRoute: "cctp", withdrawalRoute: "bridge" }, true);
    expect(routing).toEqual({ depositRouteId: "cctp", withdrawalRouteId: "legacy-bridge" });
  });

  it("官方 bridge 值落 legacy-bridge", () => {
    const routing = resolveUsdcRouting({ depositRoute: "bridge", withdrawalRoute: "bridge" }, true);
    expect(routing).toEqual({
      depositRouteId: "legacy-bridge",
      withdrawalRouteId: "legacy-bridge",
    });
  });

  it("未知值按 Legacy 兜底", () => {
    const routing = resolveUsdcRouting(
      { depositRoute: "some-future-route", withdrawalRoute: "" },
      true,
    );
    expect(routing).toEqual({
      depositRouteId: "legacy-bridge",
      withdrawalRouteId: "legacy-bridge",
    });
  });

  it("读失败（wire=null）两方向按 Legacy 兜底", () => {
    expect(resolveUsdcRouting(null, true)).toEqual({
      depositRouteId: "legacy-bridge",
      withdrawalRouteId: "legacy-bridge",
    });
  });

  it("ADR-0106 mainnet 安全门：即便 wire 给 cctp，门未开仍按 Legacy", () => {
    const routing = resolveUsdcRouting(
      { depositRoute: "cctp", withdrawalRoute: "cctp" },
      /* cctpFundingEnabled */ false,
    );
    expect(routing).toEqual({
      depositRouteId: "legacy-bridge",
      withdrawalRouteId: "legacy-bridge",
    });
  });
});

describe("defaultUsdcRouting", () => {
  it("读还没回来时两方向恒 Legacy，即便门已开（未读到 wire 前不可假设 cctp）", () => {
    expect(defaultUsdcRouting({ isCctpFundingEnabled: () => true })).toEqual({
      depositRouteId: "legacy-bridge",
      withdrawalRouteId: "legacy-bridge",
    });
  });
});
