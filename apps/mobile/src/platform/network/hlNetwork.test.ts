import { describe, expect, it } from "vitest";

import { parseHlNetwork } from "./hlNetwork";

describe("parseHlNetwork", () => {
  it("mainnet / testnet 原样放行", () => {
    expect(parseHlNetwork("mainnet")).toBe("mainnet");
    expect(parseHlNetwork("testnet")).toBe("testnet");
  });

  it("未配（undefined / 空串）→ fail-fast 抛错，不静默回落任何网", () => {
    expect(() => parseHlNetwork(undefined)).toThrow(/EXPO_PUBLIC_HL_NETWORK/);
    expect(() => parseHlNetwork("")).toThrow(/EXPO_PUBLIC_HL_NETWORK/);
  });

  it("非法值（大小写 / 拼写 / 带空白）→ 抛错，不做宽松归一", () => {
    for (const raw of ["Mainnet", "TESTNET", "main", " testnet", "testnet\n"]) {
      expect(() => parseHlNetwork(raw)).toThrow(/EXPO_PUBLIC_HL_NETWORK/);
    }
  });
});
