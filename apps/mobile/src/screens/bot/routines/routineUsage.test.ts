import { describe, expect, it } from "vitest";

import { BOT_TEMPLATES } from "@sigla/bot/shell";

import { dailyUsageTokens } from "./routineCopy";

describe("dailyUsageTokens（SIGLA-1685）", () => {
  it("Morning Brief：1 × 57k → 57.0K", () => {
    const estimate = BOT_TEMPLATES.find((t) => t.key === "morning_brief")!.costEstimate;
    expect(dailyUsageTokens(estimate)).toBe("57.0K");
  });

  it("Risk Watch：2 × 32k → 64.0K", () => {
    const estimate = BOT_TEMPLATES.find((t) => t.key === "risk_watch")!.costEstimate;
    expect(dailyUsageTokens(estimate)).toBe("64.0K");
  });

  it("Trade Review：0.14 × 35k → 4.9K", () => {
    const estimate = BOT_TEMPLATES.find((t) => t.key === "trade_review")!.costEstimate;
    expect(dailyUsageTokens(estimate)).toBe("4.9K");
  });
});
