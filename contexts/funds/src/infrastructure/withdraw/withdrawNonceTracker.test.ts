import { describe, expect, it } from "vitest";

import { createWithdrawNonceTracker } from "./withdrawNonceTracker";

function sequence(...values: number[]) {
  let index = 0;
  return () => values[index++] ?? Number.NaN;
}

describe("createWithdrawNonceTracker", () => {
  it("单签：进入 withdraw 后取到的 nonce 即提现 nonce", () => {
    const tracker = createWithdrawNonceTracker(sequence(1790749555912));
    tracker.onProgress({ phase: "withdraw", step: 1, total: 1 });
    expect(tracker.nonceManager()).toBe(1790749555912);
    expect(tracker.withdrawNonce()).toBe(1790749555912);
  });

  it("分离账户双签：先签的划转 nonce 不被记成提现 nonce", () => {
    const tracker = createWithdrawNonceTracker(sequence(100, 200));
    tracker.onProgress({ phase: "transfer", step: 1, total: 2 });
    tracker.nonceManager();
    expect(tracker.withdrawNonce()).toBeNull();
    tracker.onProgress({ phase: "withdraw", step: 2, total: 2 });
    tracker.nonceManager();
    expect(tracker.withdrawNonce()).toBe(200);
  });
});
