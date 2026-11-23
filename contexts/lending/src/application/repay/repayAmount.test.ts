import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { resolveRepayIntent } from "./repayAmount";

const capacity = {
  borrowed: new BigNumber("10.00000057"),
  spotAvailable: new BigNumber("299.64"),
  weiDecimals: 8,
};

describe("resolveRepayIntent", () => {
  it.each([
    ["", "required"],
    ["abc", "invalid"],
    ["NaN", "invalid"],
    ["Infinity", "invalid"],
    ["0", "nonPositive"],
    ["-1", "invalid"],
    ["10.00000059", "overAvailable"],
  ] as const)("拒绝输入 %s，并返回 %s", (input, expectedError) => {
    expect(resolveRepayIntent({ kind: "partial", input, capacity })).toEqual({
      valid: false,
      error: expectedError,
    });
  });

  it("手输小于 Total Borrowed 是 partial canonical string", () => {
    expect(resolveRepayIntent({ kind: "partial", input: "0003.50", capacity })).toEqual({
      valid: true,
      intent: { kind: "partial", amount: "3.5" },
    });
  });

  it("手输 ≥ Total Borrowed ⇒ max（协议 null 还清含利息；exact 会因利息累计留下 < $1 残债被拒，SIGLA-1004）", () => {
    for (const input of ["10.00000057", "10.00000058"]) {
      expect(resolveRepayIntent({ kind: "partial", input, capacity })).toEqual({
        valid: true,
        intent: { kind: "max" },
      });
    }
  });

  it("点 MAX ⇒ max（协议 null：Spot 充足全额还清含利息）", () => {
    expect(resolveRepayIntent({ kind: "max", capacity })).toEqual({
      valid: true,
      intent: { kind: "max" },
    });
  });

  it("点 MAX 但 Spot 不足借款 ⇒ 仍是 max（SIGLA-1004 实测：协议 null 按 Spot available 还到底）", () => {
    expect(
      resolveRepayIntent({
        kind: "max",
        capacity: { ...capacity, spotAvailable: new BigNumber("3.123456789") },
      }),
    ).toEqual({ valid: true, intent: { kind: "max" } });
  });

  it("超 Spot available 的手输被拒；capacity unknown 不当零；无借款 / 无 Spot 不可还", () => {
    const short = { ...capacity, spotAvailable: new BigNumber("3") };
    expect(resolveRepayIntent({ kind: "partial", input: "3.1", capacity: short })).toEqual({
      valid: false,
      error: "overAvailable",
    });
    expect(resolveRepayIntent({ kind: "max", capacity: undefined })).toEqual({
      valid: false,
      error: "availableUnknown",
    });
    expect(
      resolveRepayIntent({ kind: "max", capacity: { ...capacity, borrowed: new BigNumber(0) } }),
    ).toEqual({ valid: false, error: "nonPositive" });
    expect(
      resolveRepayIntent({
        kind: "max",
        capacity: { ...capacity, spotAvailable: new BigNumber(0) },
      }),
    ).toEqual({ valid: false, error: "nonPositive" });
  });
});
