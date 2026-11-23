import { describe, expect, it } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import { builderFeeField, type BuilderFeeIntent } from "./builderFee";

const BUILDER = "0x00000000000000000000000000000000000000b1" as Address;
const network = {
  getBuilderAddress: () => BUILDER,
  getBuilderFeeTenthsOfBp: () => 25,
};

describe("builderFeeField（venue × side 六格）", () => {
  it.each<[BuilderFeeIntent, { b: Address; f: number } | undefined]>([
    [
      { venue: "perp", side: "buy" },
      { b: BUILDER, f: 25 },
    ],
    [
      { venue: "perp", side: "sell" },
      { b: BUILDER, f: 25 },
    ],
    [
      { venue: "spot", side: "buy" },
      { b: BUILDER, f: 25 },
    ],
    [
      { venue: "spot", side: "sell" },
      { b: BUILDER, f: 25 },
    ],
    // HIP-4：outcome 买入铸 share 不计 builder fee
    [{ venue: "outcome", side: "buy" }, undefined],
    [
      { venue: "outcome", side: "sell" },
      { b: BUILDER, f: 25 },
    ],
  ])("%j → %j", (intent, expected) => {
    expect(builderFeeField(network, intent)).toEqual(expected);
  });
});
