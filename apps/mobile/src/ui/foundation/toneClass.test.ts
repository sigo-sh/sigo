import { describe, expect, it } from "vitest";

import { toneClass } from "./toneClass";

describe("toneClass", () => {
  it("中性只有一种口径：neutral = text-text-3，不传 = 主文字色", () => {
    expect(toneClass("neutral")).toBe("text-text-3");
    expect(toneClass(undefined)).toBe("text-foreground");
  });

  it("方向与语义色各取主题 token", () => {
    expect(toneClass("long")).toBe("text-long");
    expect(toneClass("short")).toBe("text-short");
    expect(toneClass("warning")).toBe("text-warning");
    expect(toneClass("info")).toBe("text-info");
  });
});
