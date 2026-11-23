import { describe, expect, it } from "vitest";

import { DESKTOP_USER_INTENT_MAX, desktopUserIntent } from "./desktopUserIntent";

describe("desktopUserIntent", () => {
  it("把用户原话压成一行", () => {
    expect(desktopUserIntent("  Log today’s ETH\n\n and  BTC funding  ")).toBe(
      "Log today’s ETH and BTC funding",
    );
  });

  it("空白 / 空串 → null（确认窗不出「你的请求」一行）", () => {
    expect(desktopUserIntent(" \n\t ")).toBeNull();
    expect(desktopUserIntent("")).toBeNull();
  });

  it("超长截断到上限并以省略号收尾，不劈开代理对", () => {
    const long = "😀".repeat(DESKTOP_USER_INTENT_MAX);
    const intent = desktopUserIntent(long);
    expect(intent).not.toBeNull();
    expect(intent!.length).toBeLessThanOrEqual(DESKTOP_USER_INTENT_MAX);
    expect(intent!.endsWith("…")).toBe(true);
    expect(intent).not.toMatch(/[\uD800-\uDBFF]…$/);
  });

  it("恰好到上限不截", () => {
    const exact = "a".repeat(DESKTOP_USER_INTENT_MAX);
    expect(desktopUserIntent(exact)).toBe(exact);
  });
});
