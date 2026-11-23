import { describe, expect, it } from "vitest";

import { resolvePortfolioAssetContract } from "./PortfolioAssetContract";

const HYPE_TOKEN_ID = "0x0d01dc56dcaaca66ad901c959b4011ec";
const tokenIds: Readonly<Partial<Record<number, string>>> = { 150: HYPE_TOKEN_ID };
const tokenIdFor = (token: number) => tokenIds[token];

describe("resolvePortfolioAssetContract", () => {
  it("结算 token（index 0 = USDC）为 native，不查 tokenId", () => {
    expect(resolvePortfolioAssetContract(0, () => "0xusdc")).toEqual({ kind: "native" });
  });

  it("其余 token 取 spot 发布的 tokenId（HYPE 不是 evmContract 零地址）", () => {
    expect(resolvePortfolioAssetContract(150, tokenIdFor)).toEqual({
      kind: "token",
      tokenId: HYPE_TOKEN_ID,
    });
  });

  it("spot meta 未收录的 token 为 unknown，不臆造身份", () => {
    expect(resolvePortfolioAssetContract(9999, tokenIdFor)).toEqual({ kind: "unknown" });
  });

  it("空 tokenId 视同未收录，不产出空缩写", () => {
    expect(resolvePortfolioAssetContract(7, () => "")).toEqual({ kind: "unknown" });
  });
});
