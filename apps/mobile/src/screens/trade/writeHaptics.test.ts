// 终局 → 触觉档位的三档映射单测（ADR-0204 决策 2：mobile 触觉只认 `finality` 一张表）。
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { TradingWriteFinality } from "@sigla/account";

const mocks = vi.hoisted(() => ({
  hapticSuccess: vi.fn(),
  hapticImpact: vi.fn(),
  hapticError: vi.fn(),
}));

vi.mock("../../platform/haptics/haptics", () => mocks);

const { playWriteHaptic } = await import("./writeHaptics");

const EXPECTED: Record<TradingWriteFinality, keyof typeof mocks> = {
  filled: "hapticSuccess",
  working: "hapticImpact",
  failed: "hapticError",
};

describe("playWriteHaptic", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each(Object.entries(EXPECTED) as [TradingWriteFinality, keyof typeof mocks][])(
    "%s ⇒ %s，且只震一次",
    (finality, haptic) => {
      playWriteHaptic(finality);
      expect(mocks[haptic]).toHaveBeenCalledTimes(1);
      const others = Object.values(mocks).filter((fn) => fn !== mocks[haptic]);
      for (const fn of others) expect(fn).not.toHaveBeenCalled();
    },
  );
});
