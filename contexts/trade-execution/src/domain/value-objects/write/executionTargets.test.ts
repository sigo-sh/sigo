import { describe, expect, it } from "vitest";

import { executionTargetsOfTools } from "./executionTargets";

describe("executionTargetsOfTools", () => {
  it("没用过执行端 → 空", () => {
    expect(executionTargetsOfTools([])).toEqual([]);
    expect(executionTargetsOfTools(["hl__place_order", "web_search", "tool_search"])).toEqual([]);
  });

  it("按包前缀判定，同类多次只记一次", () => {
    expect(
      executionTargetsOfTools(["computer__exec", "hl__place_order", "computer__read_file"]),
    ).toEqual(["computer"]);
    expect(executionTargetsOfTools(["desktop__run", "desktop__read_file"])).toEqual(["desktop"]);
  });

  it("两个包都用过 → 按固定顺序列出（卡上展示顺序稳定）", () => {
    expect(executionTargetsOfTools(["desktop__run", "hl__place_order", "computer__exec"])).toEqual([
      "computer",
      "desktop",
    ]);
  });
});
