import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { lendingMaxInputValue } from "../../domain/earnQuantityFormat";
import { resolveBorrowIntent } from "./borrowAmount";

const maxBorrow = new BigNumber("37.40709943");

describe("resolveBorrowIntent", () => {
  it.each([
    ["", "required"],
    ["abc", "invalid"],
    ["Infinity", "invalid"],
    ["0", "nonPositive"],
    ["-1", "invalid"],
    ["37.40709944", "overAvailable"],
  ] as const)("拒绝输入 %s，并返回 %s", (input, expectedError) => {
    expect(resolveBorrowIntent({ kind: "partial", input, maxBorrow })).toEqual({
      valid: false,
      error: expectedError,
    });
  });

  it("手输（即使等于 MAX）是 partial canonical string", () => {
    expect(resolveBorrowIntent({ kind: "partial", input: "037.40709943", maxBorrow })).toEqual({
      valid: true,
      intent: { kind: "partial", amount: "37.40709943" },
    });
  });

  it("🔴 MAX 回填的展示值（向下截断）提交的是显式 partial，永远没有 null / max 档（SIGLA-1398 包 I）", () => {
    const live = new BigNumber("37.407099439999");
    const displayed = lendingMaxInputValue(live, 8);
    expect(displayed).toBe("37.40709943");
    expect(resolveBorrowIntent({ kind: "partial", input: displayed, maxBorrow: live })).toEqual({
      valid: true,
      intent: { kind: "partial", amount: "37.40709943" },
    });
  });

  it("oracle 漂移让上限缩到展示值以下 ⇒ overAvailable，不静默改额", () => {
    expect(
      resolveBorrowIntent({
        kind: "partial",
        input: "37.40709943",
        maxBorrow: new BigNumber("37.4"),
      }),
    ).toEqual({ valid: false, error: "overAvailable" });
  });

  it("Max Borrow unknown / 0 不可借", () => {
    expect(resolveBorrowIntent({ kind: "partial", input: "1", maxBorrow: undefined })).toEqual({
      valid: false,
      error: "availableUnknown",
    });
    expect(
      resolveBorrowIntent({ kind: "partial", input: "1", maxBorrow: new BigNumber(0) }),
    ).toEqual({ valid: false, error: "nonPositive" });
  });
});
