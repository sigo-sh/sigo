import { createRequire } from "node:module";

import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
// tailwind.config.js / 产物都是 CommonJS，按 Node 的方式 require（同 palette.test.ts）
const tailwindConfig = require("../../../tailwind.config.js") as {
  theme: { fontSize: unknown; extend: { fontSize?: unknown } };
};
const generatedFontSize = require("./fontSize.generated.js") as Record<
  string,
  [string, { lineHeight: string }]
>;

// 字号阶梯的单一真相源是 packages/design-tokens（ADR-0186）：tailwind 只准原样接生成产物，手写一档即红
describe("mobile tailwind fontSize", () => {
  it("theme.fontSize 就是生成产物本身，不是手抄的一份", () => {
    expect(tailwindConfig.theme.fontSize).toBe(generatedFontSize);
  });

  it("整体覆写而非 extend：Tailwind 默认的 rem 字号档不存在，写了也不编译（SIGLA-1588）", () => {
    expect(tailwindConfig.theme.extend.fontSize).toBeUndefined();
  });

  it("每档都是 px 字号 + px 行高（NativeWind 在 inlineRem = 14 下不缩放 px）", () => {
    for (const [name, [size, { lineHeight }]] of Object.entries(generatedFontSize)) {
      expect(size, name).toMatch(/^\d+px$/);
      expect(lineHeight, name).toMatch(/^\d+px$/);
    }
  });
});
