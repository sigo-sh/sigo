/**
 * 预设 project 切分（ADR-0316 §1）：无 JSX 的 `.test.ts` 落 `unit` project = node 环境。
 * 若这里有 `document`，说明 `.test.ts` 又回到 jsdom，SIG-44 实测的 environment 段开销就回来了。
 */
import { describe, expect, it } from "vitest";

describe("unit project（node）", () => {
  it("没有 DOM 全局", () => {
    expect(typeof document).toBe("undefined");
    expect(typeof window).toBe("undefined");
  });

  it("根 setupFiles 照样生效：内存 localStorage 已装", () => {
    localStorage.setItem("k", "v");
    expect(localStorage.getItem("k")).toBe("v");
    localStorage.removeItem("k");
  });
});
