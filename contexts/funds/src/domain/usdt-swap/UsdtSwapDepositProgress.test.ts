import { describe, expect, it } from "vitest";

import {
  advanceUsdtSwapDeposit,
  canRetryUsdtSwapDeposit,
  canStartUsdtSwapDeposit,
  IDLE_USDT_SWAP_DEPOSIT,
  usdtSwapDepositPhase,
  type UsdtSwapDepositEvent,
  type UsdtSwapDepositProgress,
} from "./UsdtSwapDepositProgress";

function replay(...events: UsdtSwapDepositEvent[]): UsdtSwapDepositProgress {
  return events.reduce(advanceUsdtSwapDeposit, IDLE_USDT_SWAP_DEPOSIT);
}

const SWAPPED = [
  { type: "start" },
  { type: "approve-done" },
  { type: "swap-done", receivedUsdc: "4.98" },
] as const satisfies readonly UsdtSwapDepositEvent[];

describe("UsdtSwapDepositProgress", () => {
  it("全成功：approve → swap → deposit 逐步发布，receivedUsdc 在 swap 确认时落定", () => {
    const started = replay({ type: "start" });
    expect(started).toMatchObject({ approve: "pending", swap: "idle", deposit: "idle" });
    expect(usdtSwapDepositPhase(started)).toBe("running");

    const swapped = replay(...SWAPPED);
    expect(swapped).toMatchObject({
      approve: "done",
      swap: "done",
      deposit: "pending",
      receivedUsdc: "4.98",
    });

    const done = advanceUsdtSwapDeposit(swapped, { type: "deposit-done" });
    expect(done.deposit).toBe("done");
    expect(usdtSwapDepositPhase(done)).toBe("deposited");
    expect(canStartUsdtSwapDeposit(done)).toBe(false);
  });

  it("allowance 足额 ⇒ approve 是 skipped 不是 done", () => {
    expect(replay({ type: "start" }, { type: "approve-skipped" })).toMatchObject({
      approve: "skipped",
      swap: "pending",
    });
  });

  it("quote 失败 ⇒ 三步都没开始，可重新发起", () => {
    const progress = replay(
      { type: "start" },
      { type: "failed", failure: { step: "quote", reason: "unavailable" } },
    );
    expect(progress).toMatchObject({ approve: "idle", swap: "idle", deposit: "idle" });
    expect(usdtSwapDepositPhase(progress)).toBe("failed");
    expect(canStartUsdtSwapDeposit(progress)).toBe(true);
  });

  it.each([
    ["approve 未提交", { step: "approve", reason: "not-submitted" }, true],
    ["approve 回滚", { step: "approve", reason: "reverted" }, true],
    ["swap 未提交", { step: "swap", reason: "not-submitted" }, true],
    ["swap 回滚（USDT 仍在钱包）", { step: "swap", reason: "reverted" }, true],
    ["swap 未确认（资金形态未知）", { step: "swap", reason: "unconfirmed" }, false],
  ] as const)("%s ⇒ 对应步骤 failed，能否整条重发 = %s", (_label, failure, canStart) => {
    const progress = replay({ type: "start" }, { type: "failed", failure });
    expect(progress[failure.step]).toBe("failed");
    expect(canStartUsdtSwapDeposit(progress)).toBe(canStart);
    expect(canRetryUsdtSwapDeposit(progress)).toBe(false);
  });

  it("swap 成功 deposit 失败 ⇒ 只允许重试 deposit，不允许整条重发（会再花一笔 USDT）", () => {
    const failed = replay(...SWAPPED, {
      type: "failed",
      failure: { step: "deposit", reason: "not-submitted" },
    });
    expect(failed).toMatchObject({ swap: "done", deposit: "failed", receivedUsdc: "4.98" });
    expect(canRetryUsdtSwapDeposit(failed)).toBe(true);
    expect(canStartUsdtSwapDeposit(failed)).toBe(false);

    const retrying = advanceUsdtSwapDeposit(failed, { type: "retry-deposit" });
    expect(retrying).toMatchObject({ deposit: "pending", failure: null, receivedUsdc: "4.98" });
    expect(usdtSwapDepositPhase(retrying)).toBe("running");
  });

  it("deposit 结果未确认（可能已发出）⇒ 既不许重试 deposit 也不许整条重来", () => {
    const unconfirmed = replay(...SWAPPED, {
      type: "failed",
      failure: { step: "deposit", reason: "unconfirmed" },
    });
    expect(canRetryUsdtSwapDeposit(unconfirmed)).toBe(false);
    expect(canStartUsdtSwapDeposit(unconfirmed)).toBe(false);
    expect(advanceUsdtSwapDeposit(unconfirmed, { type: "retry-deposit" })).toBe(unconfirmed);
  });

  it("retry-deposit 在非 deposit 失败态被忽略", () => {
    const swapFailed = replay(
      { type: "start" },
      { type: "failed", failure: { step: "swap", reason: "reverted" } },
    );
    expect(advanceUsdtSwapDeposit(swapFailed, { type: "retry-deposit" })).toBe(swapFailed);
    expect(advanceUsdtSwapDeposit(IDLE_USDT_SWAP_DEPOSIT, { type: "retry-deposit" })).toBe(
      IDLE_USDT_SWAP_DEPOSIT,
    );
  });

  it("idle 可发起；running 不可", () => {
    expect(usdtSwapDepositPhase(IDLE_USDT_SWAP_DEPOSIT)).toBe("idle");
    expect(canStartUsdtSwapDeposit(IDLE_USDT_SWAP_DEPOSIT)).toBe(true);
    expect(canStartUsdtSwapDeposit(replay({ type: "start" }))).toBe(false);
  });
});
