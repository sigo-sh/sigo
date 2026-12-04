import { describe, expect, test } from "vitest";

import { tabKey } from "./canvas-stage.ts";

// Stage tab key (SIGO-282 review A9): structured Space + Tab pair; the same pair always returns the same key (usable as Map key or effect dependency),
// and reading Space does not rely on string parsing.
describe("tabKey", () => {
  test("同一对 Space 与标签得到同一个键，字段直接可读", () => {
    const key = tabKey("space-1", "tab-1");
    expect(tabKey("space-1", "tab-1")).toBe(key);
    expect(key).toEqual({ space: "space-1", tab: "tab-1" });
  });

  test("不同的对得到不同的键，含分隔字符的 id 也不混", () => {
    expect(tabKey("a", "b,c")).not.toBe(tabKey("a,b", "c"));
    expect(tabKey('["a"', '"b"]')).not.toBe(tabKey("a", "b"));
    expect(tabKey("a", "b")).not.toBe(tabKey("b", "a"));
  });
});
