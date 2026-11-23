import { describe, expect, it } from "vitest";

import {
  decodeOutcomeToken,
  parseOutcomeBalanceToken,
  resolveOutcomeSideMetadata,
} from "./OutcomeSide";

describe("OutcomeSide identity", () => {
  it("按 2026-08-24 官方 testnet parity 证据关联 binary side 0/1 与 sideSpecs 索引", () => {
    expect(resolveOutcomeSideMetadata(14433, [{ label: "Yes" }, { label: "No" }])).toEqual([
      { binarySide: 0, side: "yes", token: 144330, label: "Yes" },
      { binarySide: 1, side: "no", token: 144331, label: "No" },
    ]);
    expect(decodeOutcomeToken(144330)).toEqual({ outcomeId: 14433, binarySide: 0 });
    expect(decodeOutcomeToken(144331)).toEqual({ outcomeId: 14433, binarySide: 1 });
  });

  it("显式 token 冲突、越界 sideSpec 与非法 balance coin 均拒绝关联", () => {
    expect(
      resolveOutcomeSideMetadata(14433, [
        { label: "Yes", token: 999 },
        { label: "No", token: 144331 },
        { label: "Extra", token: 144332 },
      ]),
    ).toEqual([{ binarySide: 1, side: "no", token: 144331, label: "No" }]);
    expect(decodeOutcomeToken(144332)).toBeNull();
    expect(parseOutcomeBalanceToken("+144330")).toBe(144330);
    expect(parseOutcomeBalanceToken("+0144330")).toBeNull();
    expect(parseOutcomeBalanceToken("+not-a-token")).toBeNull();
  });
});
