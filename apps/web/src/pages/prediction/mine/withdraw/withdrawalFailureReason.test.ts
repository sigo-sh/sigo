import { UserRejectedRequestError } from "viem";
import { describe, expect, it } from "vitest";

import { classifyWithdrawalFailure } from "./withdrawalFailureReason";

describe("classifyWithdrawalFailure", () => {
  it("用户拒签 → rejected", () => {
    expect(
      classifyWithdrawalFailure(
        new UserRejectedRequestError(new Error("User rejected the request.")),
      ),
    ).toBe("rejected");
  });

  it("钱包/RPC 超时 → timeout（截图里的真实 viem 串）", () => {
    expect(
      classifyWithdrawalFailure(
        new Error("An unknown RPC error occurred. Details: Wallet timeout Version: viem@2.51.3"),
      ),
    ).toBe("timeout");
  });

  it("认不出 / null → unknown（绝不把原始串灌给用户）", () => {
    expect(classifyWithdrawalFailure(new Error("0xdeadbeef reverted"))).toBe("unknown");
    expect(classifyWithdrawalFailure(null)).toBe("unknown");
  });
});
