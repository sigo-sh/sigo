import { describe, expect, it } from "vitest";

import { spotWritePendingKey } from "./spotWritePendingKey";

describe("spotWritePendingKey", () => {
  it("网络 × 账户 × 动作（× 作用域）用冒号拼，与原手拼模板逐字节一致", () => {
    expect(spotWritePendingKey("testnet", "0xabc", "cancel", "@107", 42)).toBe(
      "testnet:0xabc:cancel:@107:42",
    );
    expect(spotWritePendingKey("mainnet", "0xabc", "stablecoinSwap")).toBe(
      "mainnet:0xabc:stablecoinSwap",
    );
  });

  it("缺账户 / 缺标的照原模板写出 `undefined`（只做进程内互斥键，不出网）", () => {
    expect(spotWritePendingKey("testnet", undefined, "twapCancel", undefined, 7)).toBe(
      "testnet:undefined:twapCancel:undefined:7",
    );
  });

  it("网络不同即不同键：testnet 的在途不挡 mainnet", () => {
    expect(spotWritePendingKey("testnet", "0xabc", "portfolioMarginRepay")).not.toBe(
      spotWritePendingKey("mainnet", "0xabc", "portfolioMarginRepay"),
    );
  });
});
