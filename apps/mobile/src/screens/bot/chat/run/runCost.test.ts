import { describe, expect, it } from "vitest";

import { formatRunCost } from "./runCost";

describe("formatRunCost", () => {
  it("走壳的 USD 估值口径：≥ 一分镜像门两位，不足一分印 < $0.01", () => {
    expect(formatRunCost("0.125")).toBe("≈ $0.13");
    expect(formatRunCost("12.3")).toBe("≈ $12.30");
    expect(formatRunCost("0.0042")).toBe("< $0.01");
    expect(formatRunCost("0")).toBe("≈ $0.00");
  });

  it("估不出价 / 坏值 → null", () => {
    expect(formatRunCost(null)).toBeNull();
    expect(formatRunCost("abc")).toBeNull();
    expect(formatRunCost("-1")).toBeNull();
  });
});
