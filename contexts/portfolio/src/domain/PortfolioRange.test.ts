import { describe, expect, it } from "vitest";

import type { PortfolioHistorySnapshot } from "./PortfolioHistory";
import { rangeSnapshotOf, rangeSummaryOf } from "./PortfolioRange";

const snapshot = (range: PortfolioHistorySnapshot["range"]): PortfolioHistorySnapshot => ({
  range,
  accountValueHistory: [
    { timestamp: 1, value: "100" },
    { timestamp: 2, value: "110" },
  ],
  pnlHistory: [
    { timestamp: 1, value: "0" },
    { timestamp: 2, value: "10" },
  ],
  volumeUsdc: "500",
});

describe("PortfolioRange", () => {
  it("按档位取对应 HL 窗口的快照", () => {
    const history = [snapshot("day"), snapshot("month")];
    expect(rangeSnapshotOf(history, "24H")?.range).toBe("day");
    expect(rangeSnapshotOf(history, "30D")?.range).toBe("month");
  });

  it("档位缺席时不拿别的档顶替", () => {
    expect(rangeSnapshotOf([snapshot("day")], "7D")).toBeUndefined();
    expect(rangeSummaryOf([snapshot("day")], "All")).toBeUndefined();
  });

  it("摘要出自所选档快照", () => {
    expect(rangeSummaryOf([snapshot("week")], "7D")?.pnlChangeUsdc).toBe("10");
  });
});
