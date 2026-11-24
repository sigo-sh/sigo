import { describe, expect, it } from "vitest";

import { checksumAddress, shortAddress } from "./addressFormat.ts";

// viem `getAddress` 的 EIP-55 已知向量。
const LOWER = "0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed";
const CHECKSUM = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";

describe("checksumAddress", () => {
  it("按 EIP-55 校验和输出，输入大小写不影响结果", () => {
    expect(checksumAddress(LOWER)).toBe(CHECKSUM);
    expect(checksumAddress(CHECKSUM)).toBe(CHECKSUM);
  });

  it("非 EVM 地址原样返回，不把连接标识改写成地址", () => {
    expect(checksumAddress("t7")).toBe("t7");
    expect(checksumAddress("0x1234")).toBe("0x1234");
  });
});

describe("shortAddress", () => {
  it("露出首 6 / 尾 4 位；短串不截断", () => {
    expect(shortAddress(CHECKSUM)).toBe("0x5aAe…eAed");
    expect(shortAddress("t7")).toBe("t7");
  });
});
