import { describe, expect, test } from "vitest";

import { tabKey } from "./canvas-stage.ts";

// 舞台的标签键（SIGO-282 review A9）：结构化的 Space + 标签，同一对总是同一个键（可作 Map 键、effect 依赖），
// 读 Space 不靠解析字符串。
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
