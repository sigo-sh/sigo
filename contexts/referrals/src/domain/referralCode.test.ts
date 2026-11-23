import { describe, expect, it } from "vitest";

import {
  isSubmittableReferralCode,
  nextReferralCodeInput,
  REFERRAL_CODE_MAX_LENGTH,
} from "./referralCode";

describe("nextReferralCodeInput", () => {
  it("合法输入自动转大写", () => {
    expect(nextReferralCodeInput("", "abc9")).toBe("ABC9");
  });

  it("含非字母数字字符整体拒绝，保持上一个合法值", () => {
    expect(nextReferralCodeInput("ABC", "ABC-")).toBe("ABC");
    expect(nextReferralCodeInput("ABC", "AB C")).toBe("ABC");
  });

  it("恰为 20 位可输入，21 位拒绝", () => {
    const twenty = "a".repeat(REFERRAL_CODE_MAX_LENGTH);
    expect(nextReferralCodeInput("", twenty)).toBe(twenty.toUpperCase());
    expect(nextReferralCodeInput("X", `${twenty}b`)).toBe("X");
  });

  it("清空合法", () => {
    expect(nextReferralCodeInput("ABC", "")).toBe("");
  });
});

describe("isSubmittableReferralCode", () => {
  it("空串不可提交", () => {
    expect(isSubmittableReferralCode("")).toBe(false);
  });

  it("非空字母数字可提交", () => {
    expect(isSubmittableReferralCode("ABC123")).toBe(true);
  });
});
