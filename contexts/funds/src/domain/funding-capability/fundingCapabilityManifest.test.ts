import { describe, expect, it } from "vitest";

import { FUNDING_CAPABILITY_MANIFEST } from "./fundingCapabilityManifest";

const feeAssetOf = (kind: string, asset: string) =>
  FUNDING_CAPABILITY_MANIFEST.find((e) => e.kind === kind && e.asset === asset)?.feeAsset;

describe("manifest feeAsset（SIGLA-1399：Unit fee 按 network 原生币计价）", () => {
  it.each(["2Z", "ANSEM", "BONK", "FARTCOIN", "PUMP", "SPX"])(
    "%s 充值/提现 fee 为 SOL",
    (asset) => {
      expect(feeAssetOf("unit-deposit", asset)).toBe("SOL");
      expect(feeAssetOf("unit-withdraw", asset)).toBe("SOL");
    },
  );

  it("VIRTUAL（base-erc20）充值/提现 fee 为 ETH", () => {
    expect(feeAssetOf("unit-deposit", "VIRTUAL")).toBe("ETH");
    expect(feeAssetOf("unit-withdraw", "VIRTUAL")).toBe("ETH");
  });

  it("原生币资产 fee 单位不变（回归）", () => {
    for (const asset of ["BTC", "ETH", "SOL", "AVAX", "MON", "XPL", "ZEC"]) {
      expect(feeAssetOf("unit-deposit", asset)).toBe(asset);
      expect(feeAssetOf("unit-withdraw", asset)).toBe(asset);
    }
  });
});
