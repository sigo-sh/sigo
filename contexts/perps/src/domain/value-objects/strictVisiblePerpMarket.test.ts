import { describe, expect, it } from "vitest";

import { isStrictVisiblePerpMarket } from "./strictVisiblePerpMarket";

const mainDex = (isDelisted = false) => ({ perpDex: null, isDelisted });
const hip3 = (isDelisted = false) => ({ perpDex: "xyz", isDelisted });

describe("isStrictVisiblePerpMarket", () => {
  it("主 DEX 两网恒可见", () => {
    expect(isStrictVisiblePerpMarket(mainDex(), "mainnet")).toBe(true);
    expect(isStrictVisiblePerpMarket(mainDex(), "testnet")).toBe(true);
  });

  it("HIP-3 在 mainnet 未下架可见、下架不可见", () => {
    expect(isStrictVisiblePerpMarket(hip3(), "mainnet")).toBe(true);
    expect(isStrictVisiblePerpMarket(hip3(true), "mainnet")).toBe(false);
  });

  it("HIP-3 在 testnet 恒不可见", () => {
    expect(isStrictVisiblePerpMarket(hip3(), "testnet")).toBe(false);
    expect(isStrictVisiblePerpMarket(hip3(true), "testnet")).toBe(false);
  });
});
