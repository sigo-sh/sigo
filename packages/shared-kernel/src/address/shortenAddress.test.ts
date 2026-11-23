import { describe, expect, it } from "vitest";

import { shortenAddress, shortenHash } from "./shortenAddress";

describe("shortenAddress", () => {
  it("取前 6 后 4 中间省略号", () => {
    expect(shortenAddress("0x0f47b8d0a1c2e3f4a5b6c7d8e9f0a1b2c3d4e5f6")).toBe("0x0f47…e5f6");
  });

  it("短串原样返回，空值给空串", () => {
    expect(shortenAddress("0x1234")).toBe("0x1234");
    expect(shortenAddress(undefined)).toBe("");
    expect(shortenAddress("")).toBe("");
  });
});

describe("shortenHash", () => {
  it("keeps the 0x prefix plus 4 and the last 4 characters", () => {
    expect(shortenHash("0x7bc205f43df9a1d5c7bc0aa1e7f78096c790d13d7681e66bf55d7c1b979597fe")).toBe(
      "0x7bc2…97fe",
    );
  });
});
