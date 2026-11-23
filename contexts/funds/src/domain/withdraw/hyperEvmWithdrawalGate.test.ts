import { describe, expect, it } from "vitest";

import {
  HyperEvmWithdrawalBlockedError,
  hyperEvmWithdrawalGateBlock,
} from "./hyperEvmWithdrawalGate";
import { withdrawSubmissionDisposition } from "./WithdrawError";

const OPEN = { coreDepositWalletPaused: false, usdcPaused: false, recipientBlacklisted: false };

describe("hyperEvmWithdrawalGateBlock — 提交前闸 fail closed（ADR-0159 决策 9）", () => {
  it("三个值全为 false ⇒ 闸开着", () => {
    expect(hyperEvmWithdrawalGateBlock(OPEN)).toBeNull();
  });

  it.each([
    ["coreDepositWalletPaused", { ...OPEN, coreDepositWalletPaused: true }],
    ["usdcPaused", { ...OPEN, usdcPaused: true }],
    ["recipientBlacklisted", { ...OPEN, recipientBlacklisted: true }],
  ] as const)("%s 为 true ⇒ 关着并给出该原因", (reason, reading) => {
    expect(hyperEvmWithdrawalGateBlock(reading)).toBe(reason);
  });

  it("读不到 ⇒ 关着（unreadable）", () => {
    expect(hyperEvmWithdrawalGateBlock(null)).toBe("unreadable");
  });

  it("闸挡下的错误是 preDispatch：确定没发出、可安全重试", () => {
    const error = new HyperEvmWithdrawalBlockedError("usdcPaused");
    expect(error.kind).toBe("preDispatch");
    expect(error.reason).toBe("usdcPaused");
    expect(withdrawSubmissionDisposition(error)).toBe("notSubmitted");
  });
});
