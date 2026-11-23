import { describe, expect, it } from "vitest";

import { withUsdcDefault } from "./portfolioAccountActions";

const option = (coin: string, tokenIndex: number) => ({ coin, asset: { tokenIndex } });

describe("withUsdcDefault", () => {
  it("持有 USDC 时预选那一行，候选集原样（顺序沿用余额读模型）", () => {
    const held = [option("HYPE", 150), option("USDC", 0)];
    const result = withUsdcDefault(held, option("USDC(zero)", 0));
    expect(result.initial).toBe(held[1]);
    expect(result.options).toBe(held);
  });

  it("没有 USDC 行时补一条零额度 USDC 置顶并预选", () => {
    const usdc = option("USDC", 0);
    const result = withUsdcDefault([option("HYPE", 150)], usdc);
    expect(result.initial).toBe(usdc);
    expect(result.options.map((entry) => entry.coin)).toEqual(["USDC", "HYPE"]);
  });
});
