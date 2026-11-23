import { describe, expect, it } from "vitest";

import { hlAssetId, isPreLaunchMarket } from "./perpDexMarket";
import { PerpMarket } from "./PerpMarket";

function market(fields: Partial<ConstructorParameters<typeof PerpMarket>[0]>): PerpMarket {
  return new PerpMarket({
    coin: "ZRO",
    assetIndex: 1,
    szDecimals: 1,
    maxLeverage: 10,
    onlyIsolated: false,
    isDelisted: false,
    marginMode: "strictIsolated",
    ...fields,
  });
}

describe("hlAssetId", () => {
  it("主 DEX 直接用 meta 下标", () => {
    expect(hlAssetId(0, 0)).toBe(0);
    expect(hlAssetId(0, 137)).toBe(137);
  });

  it("builder-deployed DEX 走官方公式（文档例：test:ABC dexIndex=1 idx=0 ⇒ 110000）", () => {
    expect(hlAssetId(1, 0)).toBe(110_000);
    expect(hlAssetId(2, 3)).toBe(120_003);
  });
});

describe("isPreLaunchMarket", () => {
  it("主 DEX + strictIsolated 判为 pre-launch", () => {
    expect(isPreLaunchMarket(market({}))).toBe(true);
  });

  it("CASHCAT 被官方硬编码排除", () => {
    expect(isPreLaunchMarket(market({ coin: "CASHCAT" }))).toBe(false);
  });

  it("HIP-3 市场永不算 pre-launch，即便 marginMode 相同", () => {
    expect(isPreLaunchMarket(market({ coin: "xyz:NVDA", perpDex: "xyz" }))).toBe(false);
  });

  it("marginMode 不是 strictIsolated 时排除（含缺省 null）", () => {
    expect(isPreLaunchMarket(market({ marginMode: "noCross" }))).toBe(false);
    expect(isPreLaunchMarket(market({ marginMode: null }))).toBe(false);
  });
});
