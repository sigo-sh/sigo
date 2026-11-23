import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { resolveEnterCodeAvailability } from "./enterCodeAvailability";

const ADDRESS = "0x1111111111111111111111111111111111111111" as const;

describe("resolveEnterCodeAvailability", () => {
  it("returns bound when referredBy is set, regardless of volume", () => {
    expect(
      resolveEnterCodeAvailability({ referrer: ADDRESS, code: "ABC" }, new BigNumber(999_999)),
    ).toEqual({ kind: "bound", code: "ABC" });
  });

  it("returns enterable at exactly the $10,000 threshold (boundary)", () => {
    expect(resolveEnterCodeAvailability(null, new BigNumber(10_000))).toEqual({
      kind: "enterable",
    });
  });

  it("returns volumeLocked just above the $10,000 threshold (boundary)", () => {
    expect(resolveEnterCodeAvailability(null, new BigNumber(10_000.01))).toEqual({
      kind: "volumeLocked",
    });
  });

  it("returns enterable for a fresh account with zero volume", () => {
    expect(resolveEnterCodeAvailability(null, new BigNumber(0))).toEqual({ kind: "enterable" });
  });
});
