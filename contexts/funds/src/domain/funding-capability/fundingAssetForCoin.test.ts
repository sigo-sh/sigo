import { describe, expect, it } from "vitest";

import { fundingAssetForCoin } from "./fundingAssetForCoin";
import type { FundingCapabilityManifestEntry } from "./fundingCapabilityManifest";

describe("fundingAssetForCoin", () => {
  it("perp coin 与 capability 显示符号同名，原样返回", () => {
    expect(fundingAssetForCoin("BTC", "mainnet")).toBe("BTC");
    expect(fundingAssetForCoin("USDC", "testnet")).toBe("USDC");
  });

  it("spot 上 Unit 铸造的 wrapped token 名按当前网络的 manifest 反查显示符号", () => {
    expect(fundingAssetForCoin("UBTC", "mainnet")).toBe("BTC");
    expect(fundingAssetForCoin("UFART", "mainnet")).toBe("FARTCOIN");
    expect(fundingAssetForCoin("UUUSPX", "mainnet")).toBe("SPX");
  });

  // SIGLA-924：两网命名不同——testnet 的 Unit BTC 叫 `UNIT`、SPX 叫 `USPXS`。
  it("两网命名不同，按当前网络反查，不串网", () => {
    expect(fundingAssetForCoin("UNIT", "testnet")).toBe("BTC");
    expect(fundingAssetForCoin("USPXS", "testnet")).toBe("SPX");
    expect(fundingAssetForCoin("UBTC", "testnet")).toBe("UBTC");
    expect(fundingAssetForCoin("UNIT", "mainnet")).toBe("UNIT");
  });

  it("manifest 里没有的 coin 原样返回，是否可用交给 capability 投影判", () => {
    expect(fundingAssetForCoin("HYPE", "mainnet")).toBe("HYPE");
    expect(fundingAssetForCoin("xyz:TSLA", "mainnet")).toBe("xyz:TSLA");
  });

  it("只认注入的 manifest，不持有第二份资产清单", () => {
    const manifest: FundingCapabilityManifestEntry[] = [
      {
        kind: "unit-withdraw",
        asset: "FOO",
        vendorAssetSymbol: "foo",
        coreTokens: {
          mainnet: { name: "UFOO", tokenId: "0x01" },
          testnet: { name: "TFOO", tokenId: "0x02" },
        },
        chain: { id: "foo", label: "Foo" },
        quoteKey: "foo",
        minimum: "1",
        feeAsset: "FOO",
      },
    ];
    expect(fundingAssetForCoin("UFOO", "mainnet", manifest)).toBe("FOO");
    expect(fundingAssetForCoin("UBTC", "mainnet", manifest)).toBe("UBTC");
  });
});
