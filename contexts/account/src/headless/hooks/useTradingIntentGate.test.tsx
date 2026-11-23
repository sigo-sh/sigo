// @vitest-environment jsdom
/**
 * useTradingIntentGate 单元测试 —— 门裁决是 canonical SessionState → TradingIntentGate 的 web adapter。
 *
 * 守的不变量：readiness 只由 canonical SessionState 判定（hook 结构上取不到 signer / agent 句柄）。
 * Enable Trading 连签流程已分家（ADR-0108 决策 2），覆盖在 useEnableTrading.test。
 */
import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { asAddress } from "@sigla/shared-kernel";

import type { SessionState } from "../../domain/onboarding";
import { useTradingIntentGate } from "./useTradingIntentGate";

const auth = { state: { kind: "SignedOut" } as SessionState };

vi.mock("../providers/accountContext", () => ({
  useAccountContext: () => auth,
}));

const masterAddress = asAddress("0x1111111111111111111111111111111111111111");
const agentAddress = asAddress("0x2222222222222222222222222222222222222222");

function gateFor(state: SessionState) {
  auth.state = state;
  return renderHook(() => useTradingIntentGate()).result.current;
}

describe("useTradingIntentGate", () => {
  it("NeedsApproval → NeedsEnableTrading：可表达、不可提交", () => {
    const gate = gateFor({
      kind: "NeedsApproval",
      masterAddress,
      missing: ["builderFee"],
      agentAddress,
    });
    expect(gate.kind).toBe("NeedsEnableTrading");
    expect(gate.canAttempt).toBe(true);
    expect(gate.canSubmit).toBe(false);
  });

  it("Ready → 可表达且可提交", () => {
    const gate = gateFor({
      kind: "Ready",
      masterAddress,
      agentAddress,
      builderFeeApprovedTenthsOfBp: 5,
    });
    expect(gate.kind).toBe("Ready");
    expect(gate.canAttempt).toBe(true);
    expect(gate.canSubmit).toBe(true);
  });

  it("SignedOut → NotReady；Resolving → Resolving；WrongRole → 连表达都不许", () => {
    expect(gateFor({ kind: "SignedOut" }).kind).toBe("NotReady");
    expect(gateFor({ kind: "Resolving", masterAddress }).kind).toBe("Resolving");

    const wrongRole = gateFor({ kind: "WrongRole", address: masterAddress, role: "agent" });
    expect(wrongRole.kind).toBe("WrongRole");
    expect(wrongRole.canAttempt).toBe(false);
  });
});
