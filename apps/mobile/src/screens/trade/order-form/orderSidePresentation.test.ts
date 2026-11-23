import { describe, expect, it, vi } from "vitest";

import { formatSidesByEntryMode } from "./orderSidePresentation";

describe("formatSidesByEntryMode", () => {
  const format = (side: "buy" | "sell") => (side === "buy" ? "1.0000" : "2.0000");

  it("single-submit 只格式化当前草稿 side——不读另一侧", () => {
    const spy = vi.fn(format);
    expect(formatSidesByEntryMode("single-submit", "sell", spy)).toBe("2.0000");
    expect(spy).toHaveBeenCalledExactlyOnceWith("sell");
  });

  it("single-submit 跟随草稿 side 切换（不残留上一侧的值）", () => {
    expect(formatSidesByEntryMode("single-submit", "buy", format)).toBe("1.0000");
  });

  it("dual-submit 恒显 buy / sell 双值，与草稿 side 无关", () => {
    expect(formatSidesByEntryMode("dual-submit", "sell", format)).toBe("1.0000 / 2.0000");
    expect(formatSidesByEntryMode("dual-submit", "buy", format)).toBe("1.0000 / 2.0000");
  });
});
