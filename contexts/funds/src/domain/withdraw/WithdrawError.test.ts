import { describe, expect, it } from "vitest";

import {
  InvalidWithdrawAmountError,
  withdrawSubmissionDisposition,
  WithdrawWriteError,
} from "./WithdrawError";

describe("withdrawSubmissionDisposition", () => {
  it("金额校验失败 = 确定没提交（壳可以放心让用户改金额重试）", () => {
    const error = new InvalidWithdrawAmountError("100", "10", "exceeds-max");
    expect(withdrawSubmissionDisposition(error)).toBe("notSubmitted");
  });

  it.each([
    ["preDispatch", "notSubmitted"],
    ["rejected", "notSubmitted"],
  ] as const)("WithdrawWriteError(%s) = %s", (kind, expected) => {
    expect(withdrawSubmissionDisposition(new WithdrawWriteError(kind, "boom"))).toBe(expected);
  });

  it("ambiguous = unknown：请求可能已经落到 HL，绝不能说「没提交」", () => {
    expect(
      withdrawSubmissionDisposition(new WithdrawWriteError("ambiguous", "socket hang up")),
    ).toBe("unknown");
  });

  // fail closed：没被执行器标注过的错误一律当结果未知——把「我不认识这个错」讲成
  // 「确定没提交」会诱导用户在钱已经出账的情况下再提一次。
  it("未标注的错误 fail closed 到 unknown", () => {
    expect(withdrawSubmissionDisposition(new Error("who knows"))).toBe("unknown");
    expect(withdrawSubmissionDisposition(undefined)).toBe("unknown");
  });
});
