import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import {
  createHlBookGroupingOptions,
  HlBookGrouping,
  projectHlBookGroupingStep,
} from "./HlBookGrouping";

describe("HlBookGrouping contract", () => {
  it("round-trips every legal descriptor through its canonical ID and exact wire shape", () => {
    const cases = [
      [HlBookGrouping.full(), "full", {}],
      [HlBookGrouping.significant(2), "sig:2", { nSigFigs: 2 }],
      [HlBookGrouping.significant(3), "sig:3", { nSigFigs: 3 }],
      [HlBookGrouping.significant(4), "sig:4", { nSigFigs: 4 }],
      [HlBookGrouping.significant(5, 1), "sig:5:m:1", { nSigFigs: 5 }],
      [HlBookGrouping.significant(5, 2), "sig:5:m:2", { nSigFigs: 5, mantissa: 2 }],
      [HlBookGrouping.significant(5, 5), "sig:5:m:5", { nSigFigs: 5, mantissa: 5 }],
    ] as const;

    for (const [grouping, id, wire] of cases) {
      expect(grouping.id).toBe(id);
      expect(grouping.toWire()).toEqual(wire);
      expect(HlBookGrouping.fromId(id)?.equals(grouping)).toBe(true);
    }
  });

  it("rejects illegal descriptor combinations and malformed IDs", () => {
    expect(() => HlBookGrouping.significant(4, 2)).toThrow(/mantissa/);
    expect(() => HlBookGrouping.significant(5, 3 as 1)).toThrow(/mantissa/);
    expect(() => HlBookGrouping.significant(6 as 5)).toThrow(/nSigFigs/);
    expect(HlBookGrouping.fromId("sig:5:m:3")).toBeUndefined();
    expect(HlBookGrouping.fromId("0.1")).toBeUndefined();
  });

  it.each([
    ["ETH", "1881", 2, ["0.1", "0.2", "0.5", "1", "10", "100"]],
    ["BTC", "63000", 2, ["1", "2", "5", "10", "100", "1,000"]],
    ["HYPE", "57.37", 3, ["0.001", "0.002", "0.005", "0.01", "0.1", "1"]],
    ["PUMP", "0.00277", 6, ["0.000001", "0.00001", "0.0001"]],
    ["Outcome", "0.43", 5, [".00001", ".00002", ".00005", ".0001", ".001", ".01"]],
  ])("projects and collapses the observed %s candidates", (_name, bestBid, maxDecimals, labels) => {
    const formatLabel =
      _name === "Outcome" ? (step: BigNumber) => step.toFixed().replace(/^0/, "") : undefined;
    expect(
      createHlBookGroupingOptions(
        new BigNumber(bestBid),
        maxDecimals,
        formatLabel ? { formatLabel } : {},
      ).map((option) => option.label),
    ).toEqual(labels);
  });

  it("keeps full precision as a distinct identity but an effective nSigFigs=5 alias", () => {
    const bestBid = new BigNumber("1881");
    expect(projectHlBookGroupingStep(HlBookGrouping.full(), bestBid, 2).isEqualTo("0.1")).toBe(
      true,
    );
    expect(
      projectHlBookGroupingStep(HlBookGrouping.significant(5, 1), bestBid, 2).isEqualTo("0.1"),
    ).toBe(true);
    expect(HlBookGrouping.full().equals(HlBookGrouping.significant(5, 1))).toBe(false);
  });

  it("formats the BTC 1,000 label without changing its opaque identity, step, or wire descriptor", () => {
    const option = createHlBookGroupingOptions(new BigNumber("63000"), 2).at(-1);

    expect(option?.label).toBe("1,000");
    expect(option?.id).toBe("sig:2");
    expect(option?.step.toFixed()).toBe("1000");
    expect(option?.grouping.toWire()).toEqual({ nSigFigs: 2 });
  });
});
