import { describe, expect, it } from "vitest";

import { createCoreTokenSendAsset } from "../core-token-send/CoreTokenSendAsset";
import { unitWithdrawSignedAmount, validateUnitWithdrawAmount } from "./unitWithdrawAmount";

const UBTC = createCoreTokenSendAsset({
  name: "UBTC",
  tokenIndex: 197,
  tokenId: "0x8f254b963e8468305d409b33aa137c67",
  weiDecimals: 8,
  isHyperEvmNative: false,
})!;

describe("validateUnitWithdrawAmount", () => {
  it.each([
    ["", "empty"],
    ["abc", "nan"],
    ["0", "non-positive"],
    ["0.06", "exceeds-balance"],
  ])("先过 Core Token Send 的金额校验：%s ⇒ %s", (amount, issue) => {
    expect(validateUnitWithdrawAmount(UBTC, amount, "0.05", "0.0003")).toBe(issue);
  });

  it("低于 capability 最小额 ⇒ below-minimum；恰好等于最小额放行", () => {
    expect(validateUnitWithdrawAmount(UBTC, "0.00029999", "0.05", "0.0003")).toBe("below-minimum");
    expect(validateUnitWithdrawAmount(UBTC, "0.0003", "0.05", "0.0003")).toBeNull();
  });

  it("按签名精度向下量化后再比最小额：超精度尾巴不能把金额抬过门槛", () => {
    // 0.000299999 量化到 8 位 = 0.00029999 < 0.0003
    expect(validateUnitWithdrawAmount(UBTC, "0.000299999", "0.05", "0.0003")).toBe("below-minimum");
    // >0 但量化后为 0 的输入同样拦下，不会签出 0
    expect(validateUnitWithdrawAmount(UBTC, "0.000000001", "0.05", "0.0003")).toBe("below-minimum");
  });

  it("最小额缺失 ⇒ fail closed", () => {
    expect(validateUnitWithdrawAmount(UBTC, "0.01", "0.05", null)).toBe("minimum-unavailable");
  });
});

describe("unitWithdrawSignedAmount", () => {
  it("确认页展示的即签名金额：向下量化到 token 精度、无尾随零", () => {
    expect(unitWithdrawSignedAmount(UBTC, "0.123456789")).toBe("0.12345678");
    expect(unitWithdrawSignedAmount(UBTC, "0.0100")).toBe("0.01");
  });
});
