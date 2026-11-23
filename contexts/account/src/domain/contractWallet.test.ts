import { describe, expect, it } from "vitest";

import { isContractWalletCode } from "./contractWallet";

describe("isContractWalletCode", () => {
  it.each([
    ["viem 未返回 bytecode 时判为非合约钱包", undefined, false],
    ["普通 EOA code 为空时判为非合约钱包", "0x", false],
    ["普通合约有 code 时判为合约钱包", "0x6080604052", true],
    ["EIP-7702 delegation 有 code 时仍判为非合约钱包", `0xef0100${"a".repeat(40)}`, false],
  ] as const)("%s", (_case, code, expected) => {
    expect(isContractWalletCode(code)).toBe(expected);
  });
});
