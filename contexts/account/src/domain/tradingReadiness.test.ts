import { describe, expect, it, vi } from "vitest";

import { asAddress } from "@sigla/shared-kernel";

import type { ApprovalStep, SessionState, SessionStateKind } from "./onboarding";
import { deriveTradingIntentGate, runApprovalSequence } from "./tradingReadiness";

const MASTER = asAddress(`0x${"1".repeat(40)}`);
const AGENT = asAddress(`0x${"2".repeat(40)}`);

const STATE_OF: Record<Exclude<SessionStateKind, "NeedsApproval">, SessionState> = {
  Initializing: { kind: "Initializing" },
  SignedOut: { kind: "SignedOut" },
  Preparing: { kind: "Preparing" },
  WrongRole: { kind: "WrongRole", address: MASTER, role: "agent" },
  Resolving: { kind: "Resolving", masterAddress: MASTER },
  Ready: {
    kind: "Ready",
    masterAddress: MASTER,
    agentAddress: AGENT,
    builderFeeApprovedTenthsOfBp: 10,
  },
};

describe("deriveTradingIntentGate", () => {
  it("WrongRole(multiSig) → 与其它错误角色同门：不可尝试、不可提交（SIGLA-1391）", () => {
    expect(
      deriveTradingIntentGate({ kind: "WrongRole", address: MASTER, role: "multiSig" }),
    ).toEqual({ kind: "WrongRole", canAttempt: false, canSubmit: false });
  });

  it.each([
    ["Initializing", "Resolving", false, false],
    ["SignedOut", "NotReady", true, false],
    ["Preparing", "Resolving", false, false],
    ["WrongRole", "WrongRole", false, false],
    ["Resolving", "Resolving", false, false],
    ["Ready", "Ready", true, true],
  ] as const)("%s → %s", (stateKind, gateKind, canAttempt, canSubmit) => {
    expect(deriveTradingIntentGate(STATE_OF[stateKind])).toEqual({
      kind: gateKind,
      canAttempt,
      canSubmit,
    });
  });

  it.each<readonly [ReadonlyArray<ApprovalStep>]>([
    [["agent"]],
    [["builderFee"]],
    [["agent", "builderFee"]],
  ])("NeedsApproval.missing=%j → 可表达意图但不可提交", (missing) => {
    expect(
      deriveTradingIntentGate({
        kind: "NeedsApproval",
        masterAddress: MASTER,
        missing,
        agentAddress: null,
      }),
    ).toEqual({ kind: "NeedsEnableTrading", canAttempt: true, canSubmit: false });
  });
});

/**
 * runApprovalSequence — 连签纯时序核（接口即测试面，两壳 useApprovalRunner 共用）。
 * 验：空序列短路、顺序逐签、进度 setStep（含 finally 复位）、失败即停。
 */
describe("runApprovalSequence", () => {
  it("空序列 → 直接 true，不调 approve、不报进度", async () => {
    const approve = vi.fn(async () => undefined);
    const setStep = vi.fn();
    await expect(runApprovalSequence([], approve, setStep)).resolves.toBe(true);
    expect(approve).not.toHaveBeenCalled();
    expect(setStep).not.toHaveBeenCalled();
  });

  it("按序逐签，每步前 setStep(step)，finally 复位 null，返回 true", async () => {
    const order: string[] = [];
    const approve = vi.fn(async (s: string) => {
      order.push(s);
    });
    const setStep = vi.fn();
    await expect(runApprovalSequence(["agent", "builderFee"], approve, setStep)).resolves.toBe(
      true,
    );
    expect(order).toEqual(["agent", "builderFee"]);
    expect(setStep.mock.calls).toEqual([["agent"], ["builderFee"], [null]]);
  });

  it("某步抛错 → 即停（后续步不签）、返回 false、finally 仍复位 null", async () => {
    const order: string[] = [];
    const approve = vi.fn(async (s: string) => {
      order.push(s);
      if (s === "agent") throw new Error("用户拒签");
    });
    const setStep = vi.fn();
    await expect(runApprovalSequence(["agent", "builderFee"], approve, setStep)).resolves.toBe(
      false,
    );
    expect(order).toEqual(["agent"]); // builderFee 未执行
    expect(setStep).toHaveBeenLastCalledWith(null);
  });

  it("单步序列（mobile builderFee）成功 → true", async () => {
    const approve = vi.fn(async () => undefined);
    const setStep = vi.fn();
    await expect(runApprovalSequence(["builderFee"], approve, setStep)).resolves.toBe(true);
    expect(approve).toHaveBeenCalledTimes(1);
    expect(setStep.mock.calls).toEqual([["builderFee"], [null]]);
  });
});
