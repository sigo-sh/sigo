import { describe, expect, it } from "vitest";

import { hyperUnitTreasuryAddresses } from "../index";

describe("hyperUnitTreasuryAddresses", () => {
  it("mainnet 保留原 funds 的九个 treasury / extraTreasury 地址", () => {
    expect(hyperUnitTreasuryAddresses("mainnet")).toEqual([
      "0x1c498A93b145e7a73d69691e9023F6f308e1CC3F",
      "0x8d68eFBf06fb8cf932518bcB53705E674C4852DC",
      "0x574bAFCe69d9411f662a433896e74e4F153096FA",
      "0x8DAfBe89302656a7Df43c470e9EbCB4c540835c0",
      "0x1f6093D33DB935b2Ebd81D23312dA5F11759973E",
      "0xA822a9cEB6D6CB5b565bD10098AbCFA9Cf18D748",
      "0xE6111266AfdcdF0b1fE8505028cC1f7419d798a7",
      "0x24DE6B77e8bc31c40Aa452926daa6BBaB7a71B0f",
      "0x54cd89623888e8010fdEa1C62e86265A9c6dA950",
    ]);
  });

  it("testnet 保留原 funds 的九个 treasury / extraTreasury 地址", () => {
    expect(hyperUnitTreasuryAddresses("testnet")).toEqual([
      "0xFE8e7572ee31098845f822E68D37DdDd2F52dF71",
      "0x58Bb323e919297a8e3621B3aa58DA0538f53205D",
      "0x5B6Fce52630f5f11FC9b77DfA5cFa8970f944Ec2",
      "0xdC78799911e46bacA335e6c5BA50dA89e9885520",
      "0x2d1e9d7702fc42a1dc0d19c5a4e46925d5b7d9ac",
      "0x8ac07902383196B25a8A48eFEB5A59E317da789e",
      "0xbFDf5fb5680cD15375f751F6262143fC4b3f6E1e",
      "0x6777Dba3e54300b7C69f68Fa6F796e5e7d0d0C61",
      "0xf3b6BE5fB66f4e1a7F74454E9579985f038579BC",
    ]);
  });
});
