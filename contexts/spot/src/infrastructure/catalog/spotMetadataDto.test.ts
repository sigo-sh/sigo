import { describe, expect, it } from "vitest";

import { SpotMarket } from "../../domain/entities/SpotMarket";
import { projectSpotMetadata, type SpotMetadataDto } from "./spotMetadataDto";

const DTO: SpotMetadataDto = {
  markets: [
    {
      name: "HYPE",
      tokenIdx: 150,
      assetIndex: 107,
      wsCoin: "@107",
      szDecimals: 2,
      quote: "USDC",
      quoteTokenIdx: 0,
      tokenId: "0x0d01dc56dcaaca66ad901c959b4011ec",
      isCanonical: false,
      isStrict: true,
      baseDisplayName: "HYPE",
      quoteDisplayName: "USDC",
      baseWeiDecimals: 8,
    },
  ],
  tokens: [
    {
      name: "USDC",
      displayName: "USDC",
      index: 0,
      tokenId: "0x6d1e7cde53ba9467b783cb7c530ce054",
      szDecimals: 8,
      weiDecimals: 8,
      evmContract: null,
      isHyperEvmNative: false,
    },
    {
      name: "HYPE",
      displayName: "HYPE",
      fullName: "Hyperliquid",
      index: 150,
      tokenId: "0x0d01dc56dcaaca66ad901c959b4011ec",
      szDecimals: 2,
      weiDecimals: 8,
      evmContract: null,
      isHyperEvmNative: true,
    },
  ],
};

describe("projectSpotMetadata（ADR-0169 记忆化投影）", () => {
  it("DTO 经 JSON 往返后投影出同样的 SpotMarket 实体——缓存单元可安全落盘", () => {
    const restored = projectSpotMetadata(JSON.parse(JSON.stringify(DTO)) as SpotMetadataDto);
    const market = restored.markets[0];

    expect(market).toBeInstanceOf(SpotMarket);
    expect(market?.displayName).toBe(projectSpotMetadata(DTO).markets[0]?.displayName);
    expect(restored.tokens).toEqual(DTO.tokens);
    expect([...restored.tokenWeiDecimals]).toEqual([
      [0, 8],
      [150, 8],
    ]);
  });

  it("同一 DTO 引用恒返回同一实体引用；新 DTO 才重建", () => {
    const first = projectSpotMetadata(DTO);
    for (let i = 0; i < 99; i += 1) expect(projectSpotMetadata(DTO)).toBe(first);
    expect(projectSpotMetadata({ ...DTO }).markets).not.toBe(first.markets);
  });
});
