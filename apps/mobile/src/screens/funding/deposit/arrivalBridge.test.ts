import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import type { FundingRoute, FundingRouteQuote } from "@sigla/funds";
import { depositArrivalReadiness, fundingRouteQuote, getFundingRoutes } from "@sigla/funds/testing";

import { platformRuntime } from "../../../boot/platformRuntime";
import { arrivalBridgePhase, type ArrivalBridgeStatus } from "./arrivalBridge";

const LEGACY = getFundingRoutes(platformRuntime.network, "deposit", {
  depositRouteId: "legacy-bridge",
  withdrawalRouteId: "legacy-bridge",
}).find(
  (route): route is Extract<FundingRoute, { id: "legacy-bridge" }> => route.id === "legacy-bridge",
);
if (!LEGACY) throw new Error("legacy route missing");

interface PhaseInput {
  readonly usdcBalance: BigNumber | undefined;
  readonly ethBalance: BigNumber | undefined;
  readonly quote: FundingRouteQuote | null;
  readonly bridgeStatus: ArrivalBridgeStatus;
}

/** 余额就绪度走 funds 判据（与 `depositArrivalReadiness` 同一份），再交给本模块排相位。 */
function phaseOf({ bridgeStatus, ...balances }: PhaseInput) {
  return arrivalBridgePhase({ readiness: depositArrivalReadiness(balances), bridgeStatus });
}

const READY: PhaseInput = {
  usdcBalance: new BigNumber("10"),
  ethBalance: new BigNumber("0.01"),
  quote: fundingRouteQuote(LEGACY, "deposit", null),
  bridgeStatus: "idle",
};

describe("arrivalBridgePhase", () => {
  it("余额与报价齐备 ⇒ ready（等用户点按，不自动发）", () => {
    expect(phaseOf(READY)).toBe("ready");
  });

  it("余额 / 报价未就绪 ⇒ loading", () => {
    expect(phaseOf({ ...READY, usdcBalance: undefined })).toBe("loading");
    expect(phaseOf({ ...READY, ethBalance: undefined })).toBe("loading");
    expect(phaseOf({ ...READY, quote: null })).toBe("loading");
  });

  it("USDC 不足最低额 ⇒ need-funds；够了但 ETH 不够 gas ⇒ need-gas", () => {
    const minimum = READY.quote?.minimum ?? new BigNumber(0);
    expect(phaseOf({ ...READY, usdcBalance: minimum.minus("0.000001") })).toBe("need-funds");
    expect(phaseOf({ ...READY, usdcBalance: new BigNumber(0) })).toBe("need-funds");
    expect(phaseOf({ ...READY, usdcBalance: minimum })).toBe("ready");
    expect(phaseOf({ ...READY, ethBalance: new BigNumber("0.0001") })).toBe("need-gas");
  });

  it("桥 mutation 状态优先于余额（发出后余额回落不回退成 need-funds）", () => {
    const drained = { ...READY, usdcBalance: new BigNumber(0) };
    expect(phaseOf({ ...drained, bridgeStatus: "pending" })).toBe("bridging");
    expect(phaseOf({ ...drained, bridgeStatus: "success" })).toBe("submitted");
    expect(phaseOf({ ...drained, bridgeStatus: "error" })).toBe("error");
  });
});
