// @vitest-environment jsdom
/**
 * `.test.ts` 真要 DOM 时的唯一口子：文件头 `@vitest-environment jsdom` docblock（不改名、不建白名单）。
 * 同时证明根 `setupFiles` 的 jsdom stub 在 docblock 文件里也生效。
 */
import { describe, expect, it } from "vitest";

describe("docblock 切 jsdom 的 .test.ts", () => {
  it("有 document / window", () => {
    expect(typeof document).toBe("object");
    expect(document.body).toBeTruthy();
  });

  it("setup 的 matchMedia stub 已挂到 window", () => {
    expect(window.matchMedia("(max-width: 768px)").matches).toBe(false);
  });
});
