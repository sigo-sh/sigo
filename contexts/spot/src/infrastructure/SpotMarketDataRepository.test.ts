import type { InfoClient } from "@nktkas/hyperliquid";
import { describe, expect, it, vi } from "vitest";

import { SpotMarketDataRepository } from "./SpotMarketDataRepository";

const TOKENS = [
  { name: "USDC", index: 0, szDecimals: 8, weiDecimals: 8, tokenId: "0x0", isCanonical: true },
  { name: "PURR", index: 1, szDecimals: 0, weiDecimals: 5, tokenId: "0x1", isCanonical: true },
  { name: " HYPE ", index: 150, szDecimals: 2, weiDecimals: 8, tokenId: "0x2", isCanonical: false },
];

function repoOver(ctxs: ReadonlyArray<Record<string, unknown>>) {
  const spotMetaAndAssetCtxs = vi.fn().mockResolvedValue([
    {
      tokens: TOKENS,
      universe: [
        { name: "PURR/USDC", tokens: [1, 0], index: 0, isCanonical: true },
        { name: "@107", tokens: [150, 0], index: 107, isCanonical: false },
        // 拓扑缺 token：不是可交易 pair，不出行。
        { name: "@999", tokens: [998, 0], index: 999, isCanonical: false },
      ],
    },
    ctxs,
  ]);
  return new SpotMarketDataRepository({ spotMetaAndAssetCtxs } as unknown as InfoClient);
}

function ctx(coin: string, markPx: string) {
  return {
    coin,
    markPx,
    prevDayPx: "1",
    dayNtlVlm: "10",
    midPx: null,
    circulatingSupply: "100",
  };
}

describe("SpotMarketDataRepository.getMarkets", () => {
  it("价格按 ctx.coin 配 universe name，不按下标（mainnet ctxs 与 universe 错位，SIGLA-1657）", async () => {
    // 下标 0 / 1 上故意放无关市场与倒序：按下标取价会把 @105 的价给 PURR、把 PURR 的价给 HYPE。
    const markets = await repoOver([
      ctx("@105", "0.08"),
      ctx("@107", "40.5"),
      ctx("PURR/USDC", "0.2"),
    ]).getMarkets();
    expect(
      markets.map((m) => ({
        wsCoin: m.wsCoin,
        base: m.base,
        quote: m.quote,
        markPx: m.ticker?.markPx.toFixed() ?? null,
      })),
    ).toEqual([
      { wsCoin: "PURR/USDC", base: "PURR", quote: "USDC", markPx: "0.2" },
      { wsCoin: "@107", base: "HYPE", quote: "USDC", markPx: "40.5" },
    ]);
  });

  it("universe 有、ctxs 里找不到同名 coin 的 pair：ticker 为 null（不借邻位的价）", async () => {
    const markets = await repoOver([ctx("@107", "40.5")]).getMarkets();
    expect(markets.find((m) => m.wsCoin === "PURR/USDC")?.ticker).toBeNull();
  });
});

describe("SpotMarketDataRepository.getL2Book", () => {
  it("透传 nSigFigs；levels[0] = bids、levels[1] = asks", async () => {
    const l2Book = vi.fn().mockResolvedValue({
      coin: "@107",
      time: 1,
      levels: [[{ px: "40", sz: "2", n: 1 }], [{ px: "41", sz: "3", n: 2 }]],
    });
    const repo = new SpotMarketDataRepository({ l2Book } as unknown as InfoClient);
    await expect(repo.getL2Book("@107", 3)).resolves.toEqual({
      coin: "@107",
      time: 1,
      bids: [{ px: "40", sz: "2" }],
      asks: [{ px: "41", sz: "3" }],
    });
    expect(l2Book).toHaveBeenCalledWith({ coin: "@107", nSigFigs: 3 });
  });
});
