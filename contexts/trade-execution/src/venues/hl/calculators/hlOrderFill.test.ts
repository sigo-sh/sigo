import { describe, expect, it } from "vitest";

import { filledSizeOf } from "./hlOrderFill";

describe("filledSizeOf", () => {
  it("已成交 = 原始量 − 剩余量；剩余不小于原始时为 0", () => {
    expect(filledSizeOf({ origSz: "0.03", sz: "0.01" })).toBe("0.02");
    expect(filledSizeOf({ origSz: "0.03", sz: "0" })).toBe("0.03");
    expect(filledSizeOf({ origSz: "0.03", sz: "0.03" })).toBe("0");
  });
});
