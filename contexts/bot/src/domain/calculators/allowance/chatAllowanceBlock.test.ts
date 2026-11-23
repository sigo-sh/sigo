import { describe, expect, it } from "vitest";

import type { ModelAccessView } from "../../value-objects/chatProtocol";
import { chatAllowanceBlock } from "./chatAllowanceBlock";

const RESETS_AT = "2026-11-05T00:00:00.000Z";

function view(mode: "hosted" | "byok", exhausted: boolean): ModelAccessView {
  return {
    mode,
    hostedUnavailable: false,
    usage: {
      usedRatio: exhausted ? "1" : "0.3",
      exhausted,
      resetsAt: RESETS_AT,
      starterExpiresAt: null,
      routinesPausedUntil: null,
      history: [],
      computerRunSecondsToday: null,
    },
  };
}

describe("chatAllowanceBlock", () => {
  it("托管 + 耗尽 → 阻断并带重置时刻", () => {
    expect(chatAllowanceBlock(view("hosted", true), null)).toEqual({ resetsAt: RESETS_AT });
  });

  it("刚被 allowance_exhausted 拒：用量没刷新也阻断；用量没到也阻断（以服务端拒绝为准）", () => {
    expect(chatAllowanceBlock(undefined, "allowance_exhausted")).toEqual({ resetsAt: null });
    expect(chatAllowanceBlock(view("hosted", false), "allowance_exhausted")).toEqual({
      resetsAt: RESETS_AT,
    });
  });

  it("没耗尽 / BYOK 不阻断", () => {
    expect(chatAllowanceBlock(view("hosted", false), null)).toBeNull();
    expect(chatAllowanceBlock(view("byok", true), "allowance_exhausted")).toBeNull();
    expect(chatAllowanceBlock(undefined, "no_credential")).toBeNull();
  });
});
