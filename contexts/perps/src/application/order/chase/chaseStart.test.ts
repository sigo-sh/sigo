import { describe, expect, it } from "vitest";

import { PerpMarket } from "../../../domain/entities/PerpMarket";
import { assessChaseStart, countActiveChaseSessions, hasActiveChaseSession } from "./chaseStart";

const market = new PerpMarket({
  coin: "BTC",
  assetIndex: 0,
  szDecimals: 3,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});

describe("assessChaseStart", () => {
  const assess = (overrides: Partial<Parameters<typeof assessChaseStart>[0]> = {}) =>
    assessChaseStart({
      market,
      side: "sell",
      size: "0.25",
      reduceOnly: true,
      boundary: { boundaryPrice: "47500", distanceExceeded: false, valid: true },
      activeCount: 0,
      hasActiveFor: () => false,
      ...overrides,
    });

  it("构建同一种 reduce-only Chase intent", () => {
    expect(assess().vars).toEqual({
      kind: "chase",
      market,
      side: "sell",
      size: "0.25",
      reduceOnly: true,
      boundaryPrice: "47500",
    });
  });

  it("复用三道 Chase 守卫", () => {
    expect(assess({ activeCount: 5 }).blockers).toContain("chaseActiveLimit");
    expect(assess({ hasActiveFor: () => true }).blockers).toContain("chaseDuplicateSide");
    expect(
      assess({ boundary: { boundaryPrice: "47500", distanceExceeded: true, valid: true } })
        .blockers,
    ).toContain("chaseDistanceExceeded");
  });

  it("跨市场类型合计活跃会话，并按 market type + key + side 判重", () => {
    const sessions = [
      { status: "active" as const, side: "buy" as const, market },
      {
        status: "active" as const,
        side: "sell" as const,
        market: { marketType: "spot" as const, chaseKey: "@1035" },
      },
      { status: "stopped" as const, side: "buy" as const, market },
    ];
    expect(countActiveChaseSessions(sessions)).toBe(2);
    expect(hasActiveChaseSession(sessions, market, "buy")).toBe(true);
    expect(hasActiveChaseSession(sessions, { marketType: "spot", chaseKey: "@1035" }, "buy")).toBe(
      false,
    );
  });
});
