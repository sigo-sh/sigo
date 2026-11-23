import { describe, expect, it } from "vitest";

import { safeBN } from "@sigla/shared-kernel";

import { applyDiscount, resolveFeeTierIndex } from "./feeTier";

const CUTOFFS = ["5000000", "25000000", "100000000"].map((value) => safeBN(value));

describe("resolveFeeTierIndex", () => {
  it("零量 = Tier 0", () => {
    expect(resolveFeeTierIndex(safeBN(0), CUTOFFS)).toBe(0);
  });

  it("恰好等于 cutoff 仍在低一档，多 1 美分才升档", () => {
    expect(resolveFeeTierIndex(safeBN("5000000"), CUTOFFS)).toBe(0);
    expect(resolveFeeTierIndex(safeBN("5000000.01"), CUTOFFS)).toBe(1);
  });

  it("超过全部 cutoff = 最高档；无 cutoff = Tier 0", () => {
    expect(resolveFeeTierIndex(safeBN("999999999"), CUTOFFS)).toBe(3);
    expect(resolveFeeTierIndex(safeBN("999999999"), [])).toBe(0);
  });
});

describe("applyDiscount", () => {
  it("rate × (1 − discount)，无浮点漂移", () => {
    expect(applyDiscount("0.00045", safeBN("0.4"))).toBe("0.00027");
    expect(applyDiscount("0.0", safeBN("0.4"))).toBe("0");
  });
});
