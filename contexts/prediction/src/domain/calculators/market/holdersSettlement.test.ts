import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { projectHoldersSettlement } from "./holdersSettlement";
import type { LifecycleSide } from "./marketLifecycle";

const side = (tokenId: string, label: string, price: number): LifecycleSide => ({
  tokenId,
  label,
  price: new BigNumber(price),
});

describe("projectHoldersSettlement", () => {
  it("🔴 未裁决时一侧价 0.985 ⇒ 仍 live（高价是市场定价不是结果）", () => {
    // 反证：把判据写成「有一侧接近 1」，这条必红——窗口结束前一刻两侧实测就是 0.985 / 0.015。
    expect(
      projectHoldersSettlement({
        isResolved: false,
        sides: [side("up", "Up", 0.985), side("down", "Down", 0.015)],
      }),
    ).toEqual({ kind: "live" });
  });

  it("已裁决 + 一侧价 = 1 ⇒ settled，赢家取该侧 tokenId（不靠下标）", () => {
    expect(
      projectHoldersSettlement({
        isResolved: true,
        sides: [side("yes", "Yes", 0), side("no", "No", 1)],
      }),
    ).toEqual({ kind: "settled", winnerTokenId: "no" });
  });

  it("已裁决但两侧都非 1（50-50 裁决）⇒ settled + winnerTokenId 为 null，判不出就不猜", () => {
    expect(
      projectHoldersSettlement({
        isResolved: true,
        sides: [side("yes", "Yes", 0.5), side("no", "No", 0.5)],
      }),
    ).toEqual({ kind: "settled", winnerTokenId: null });
  });
});
