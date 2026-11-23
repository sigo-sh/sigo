import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { hasEnoughGas, MIN_GAS_ETH } from "./depositGas";

describe("hasEnoughGas", () => {
  it("余额 >= 阈值 → true（含恰好相等）", () => {
    expect(hasEnoughGas(MIN_GAS_ETH)).toBe(true);
    expect(hasEnoughGas("0.01")).toBe(true);
    expect(hasEnoughGas(new BigNumber(MIN_GAS_ETH))).toBe(true);
  });

  it("余额 < 阈值 → false", () => {
    expect(hasEnoughGas("0.00001")).toBe(false);
    expect(hasEnoughGas("0")).toBe(false);
  });

  it("余额未知（null/undefined/空串）→ false", () => {
    expect(hasEnoughGas(null)).toBe(false);
    expect(hasEnoughGas(undefined)).toBe(false);
    expect(hasEnoughGas("")).toBe(false);
  });

  it("支持自定义阈值（testnet 实测回填用）", () => {
    expect(hasEnoughGas("0.001", "0.0005")).toBe(true);
    expect(hasEnoughGas("0.0001", "0.0005")).toBe(false);
  });
});
