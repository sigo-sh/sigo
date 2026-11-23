import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { resolveSupplyIntent } from "./supplyAmount";

describe("resolveSupplyIntent", () => {
  it.each([
    ["", "required"],
    ["abc", "invalid"],
    ["NaN", "invalid"],
    ["Infinity", "invalid"],
    ["0", "nonPositive"],
    ["-1", "invalid"],
    ["10.00000001", "overBalance"],
  ] as const)("拒绝 exact 输入 %s，并返回 %s", (value, error) => {
    expect(
      resolveSupplyIntent({ kind: "exact", input: value, available: new BigNumber("10") }),
    ).toEqual({ valid: false, error });
  });

  it("余额 unknown 时 exact 与 full 都 fail closed", () => {
    expect(resolveSupplyIntent({ kind: "exact", input: "1", available: undefined })).toEqual({
      valid: false,
      error: "balanceUnknown",
    });
    expect(resolveSupplyIntent({ kind: "full", available: undefined })).toEqual({
      valid: false,
      error: "balanceUnknown",
    });
  });

  it("exact 输出无指数 canonical decimal string，即使恰好等于 MAX 仍保持 exact", () => {
    expect(
      resolveSupplyIntent({
        kind: "exact",
        input: "00010.00000000",
        available: new BigNumber("10"),
      }),
    ).toEqual({ valid: true, intent: { kind: "exact", amount: "10" } });
  });

  it("合法高精度 exact 不经过 JS number", () => {
    expect(
      resolveSupplyIntent({
        kind: "exact",
        input: ".00000001",
        available: new BigNumber("0.00000002"),
      }),
    ).toEqual({ valid: true, intent: { kind: "exact", amount: "0.00000001" } });
  });

  it("full 只表达协议 full intent，不把展示余额转成 exact amount", () => {
    expect(resolveSupplyIntent({ kind: "full", available: new BigNumber("531.13503119") })).toEqual(
      { valid: true, intent: { kind: "full" } },
    );
  });

  it("Confirm 使用最新余额重新拒绝 stale exact amount", () => {
    expect(
      resolveSupplyIntent({
        kind: "exact",
        input: "1.23",
        available: new BigNumber("1.22999999"),
      }),
    ).toEqual({ valid: false, error: "overBalance" });
  });
});
