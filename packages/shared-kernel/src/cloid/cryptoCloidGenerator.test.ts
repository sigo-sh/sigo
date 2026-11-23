/**
 * createCryptoCloidGenerator：生成合法 HL cloid（`0x` + 32 hex），每次不同。
 */
import { describe, expect, it } from "vitest";

import { createCryptoCloidGenerator } from "./cryptoCloidGenerator";

describe("createCryptoCloidGenerator", () => {
  it("生成 0x 前缀 + 32 位 hex（128-bit）", () => {
    const gen = createCryptoCloidGenerator();
    const cloid = gen.next();
    expect(cloid).toMatch(/^0x00[0-9a-f]{30}$/);
  });

  it("连续生成不重复（极高概率）", () => {
    const gen = createCryptoCloidGenerator();
    const seen = new Set<string>();
    for (let i = 0; i < 1000; i++) seen.add(gen.next());
    expect(seen.size).toBe(1000);
  });
});
