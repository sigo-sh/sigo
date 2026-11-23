import { describe, expect, it } from "vitest";

import { formatRunCost } from "./runCost";

describe("formatRunCost", () => {
  it("缺失 / 非法 → null", () => {
    expect(formatRunCost(null)).toBeNull();
    expect(formatRunCost("abc")).toBeNull();
    expect(formatRunCost("-1")).toBeNull();
  });
  it("不足一分印 < $0.01", () => {
    expect(formatRunCost("0.0004")).toBe("< $0.01");
  });
  it("其余走镜像门并带 ≈", () => {
    expect(formatRunCost("1.5")).toMatch(/^≈ \$1\.50$/);
  });
});
