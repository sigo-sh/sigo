import { createRequire } from "node:module";

import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
// tailwind.config.js 是 CommonJS，按 Node 的方式 require（同 fontSize.test.ts）
const tailwindConfig = require("../../../tailwind.config.js") as {
  theme: { extend: { spacing?: Record<string, string> } };
};

// 页边距 token（SIGLA-1772）：稿里页边距恒 16pt；`px-4` 在 inlineRem = 14 下是 14pt（ADR-0121）
describe("mobile tailwind spacing.gutter", () => {
  it("gutter = 16px（px 值不吃 inlineRem 缩放）", () => {
    expect(tailwindConfig.theme.extend.spacing?.gutter).toBe("16px");
  });
});
