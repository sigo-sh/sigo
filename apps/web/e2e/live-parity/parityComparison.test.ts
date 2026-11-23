import { describe, expect, it } from "vitest";

import type { ParitySnapshot } from "../differential/paritySnapshot";
import { displayedSnapshotMismatches } from "./parityComparison";

const REFERENCE: ParitySnapshot = {
  mark: "64496",
  oracle: "64518",
  changeAbsolute: "484",
  changePercent: "0.76",
  volume: "661785981.14",
  openInterestUsd: "2421864910.06",
  fundingPercent: "0.0013",
};

describe("displayedSnapshotMismatches", () => {
  it("两端归一化后的展示逐字段相同时无差异", () => {
    expect(displayedSnapshotMismatches(REFERENCE, REFERENCE)).toEqual([]);
  });

  it("只报告真实不同的展示字段", () => {
    expect(
      displayedSnapshotMismatches(
        { ...REFERENCE, changeAbsolute: "483", volume: "661785981.13" },
        REFERENCE,
      ),
    ).toEqual([
      "changeAbsolute: Sigla=483, Hyperliquid=484",
      "volume: Sigla=661785981.13, Hyperliquid=661785981.14",
    ]);
  });
});
